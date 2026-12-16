---
# SAMPLE CONTENT — a structural draft. Verify every source reference against the Faiss version you analyze.
title: "Inside Faiss Memory-Optimized Search"
description: "Source-level analysis of memory mapping and HNSW traversal in Faiss."
pubDatetime: 2026-12-16T00:00:00Z
type: deep-dive
tags:
  - opensearch
  - faiss
  - vector-search
featured: true
draft: false
---

HNSW indexes are usually treated as in-memory structures: load the whole graph and every vector into RAM, then search. This post reads the Faiss HNSW implementation to answer a narrower question. **Which bytes does a query actually touch, and what changes when the index is served from the OS page cache instead of being fully resident?**

<!-- TODO: add the OpenSearch k-NN context (memory-optimized search mode) and link the exact Faiss commit analyzed. -->

## Where the memory goes

`IndexHNSWFlat` is an `IndexHNSW` whose `storage` is an `IndexFlat`. The index has two large allocations:

1. **Vectors.** `storage->codes` is one contiguous array of $n \cdot d \cdot 4$ bytes for float32.
2. **The graph.** `struct HNSW` in `faiss/impl/HNSW.h` stores every adjacency list in one flat array.

```cpp title="faiss/impl/HNSW.h (abridged, types simplified)" {9}
struct HNSW {
    /// level of each vector (base level = 1), size = ntotal
    std::vector<int> levels;
    /// offsets[i] is the offset in the neighbors array where vector i is stored
    /// size ntotal + 1
    std::vector<size_t> offsets;
    /// neighbors[offsets[i]:offsets[i+1]] is the list of neighbors of vector i
    /// for all levels. this is where all storage goes.
    std::vector<storage_idx_t> neighbors;

    /// cumulative number of neighbors stored per layer
    std::vector<int> cum_nneighbor_per_level;

    storage_idx_t entry_point = -1;
    int max_level = -1;
    int efConstruction = 40;
    int efSearch = 16;
};
```

Level 0 gets $2M$ neighbor slots and every upper level gets $M$. A node's level $L$ (0-based) follows a geometric distribution with $P(L = l) = M^{-l}(1 - M^{-1})$, so

$$
\mathbb{E}[L] = \sum_{l \ge 0} l \, M^{-l}\left(1 - \tfrac{1}{M}\right) = \frac{1}{M - 1}
$$

and the expected graph cost per vector, with 4-byte ids, is

$$
B_{\text{graph}} \approx 4\left(2M + \frac{M}{M-1}\right) + \underbrace{8}_{\texttt{offsets}} + \underbrace{4}_{\texttt{levels}} \ \text{bytes.}
$$

For $M = 32$ and $d = 768$, that is about $272$ bytes of graph against $3{,}072$ bytes of vector. **Vectors are over 90% of the index.** Any memory-optimization strategy that ignores them is optimizing the wrong thing.

## The search path

`HNSW::search` runs in two phases:

```mermaid
flowchart TD
  Q([query]) --> EP[entry_point at max_level]
  EP --> G["greedy_update_nearest<br/>levels max_level … 1"]
  G -->|closest node| B["search_from_candidates<br/>level 0, beam = efSearch"]
  B --> R([top-k results])
```

The upper levels hold only a $1/M$ fraction of nodes and are visited by every query, so they stay hot in any cache. Level 0 is where the bytes go. A simplified version of the loop:

```cpp title="Level-0 beam search (simplified from faiss/impl/HNSW.cpp)" showLineNumbers {9,13}
// candidates: min-heap by distance; results: max-heap capped at ef
while (!candidates.empty()) {
    auto [d0, v0] = candidates.pop_min();
    if (results.size() >= ef && d0 > results.top().dist) break;

    size_t begin, end;
    hnsw.neighbor_range(v0, /*level=*/0, &begin, &end);
    for (size_t j = begin; j < end; j++) {
        storage_idx_t v1 = hnsw.neighbors[j];
        if (v1 < 0) break;          // unused slot (-1 padding)
        if (vt.get(v1)) continue;   // already visited
        vt.set(v1);
        float d = qdis(v1);         // reads d * 4 bytes of storage
        // ... push into candidates / results if closer than results.top()
    }
}
```

Lines 9 and 13 carry the cost. Each expanded node reads one adjacency list (line 9), which is contiguous at $8M$ bytes and usually one page. It then computes distances to every _unvisited_ neighbor (line 13), and each of those is a scattered read of $4d$ bytes. With $H$ expansions and an unvisited fraction $u$, a query touches roughly

$$
\text{pages}(q) \approx H \left(1 + 2M \cdot u \cdot \left\lceil \tfrac{4d}{4096} \right\rceil \right)
$$

random 4 KiB pages. For $M = 16$, $d = 768$, a few hundred expansions, and $u \approx 0.5$, that is on the order of **thousands of random page reads per query**.

## What memory mapping changes

| Mode                  | Load                     | Steady-state memory              | Cold-query cost              |
| --------------------- | ------------------------ | -------------------------------- | ---------------------------- |
| Deserialize (default) | Read and copy whole file | Full index in process memory     | None after load              |
| `mmap`-backed arrays  | Map file, no copy        | Page cache, evictable and shared | Major fault per missing page |

Because `neighbors` and the flat `codes` are plain contiguous arrays, they can point straight into a mapped file. There is no pointer fix-up to do. The cost moves from load time and RSS to query time:

```mermaid
flowchart LR
  A[distance / neighbor read] --> C{page resident?}
  C -- yes --> D["DRAM, ~100 ns"]
  C -- no --> F["major fault → NVMe read<br/>~10–100 µs"]
  F --> D
```

At thousands of pages per query, even a 5% miss rate puts hundreds of device reads on the critical path. The latency tail is set by the page-cache hit rate, not by the algorithm.

Measure it directly instead of guessing:

```bash
# Cold-cache run: count major/minor page faults (Linux)
sync && echo 3 | sudo tee /proc/sys/vm/drop_caches
perf stat -e major-faults,minor-faults -- ./bench_search --index hnsw32.faiss --ef 100
```

## Making paged search viable

1. **Pin the graph, page the vectors.** The graph is under 10% of the bytes but is read on every hop.
2. **Traverse on compressed codes and rerank from disk.** Keep 8-bit or PQ codes in memory for traversal, and read full-precision vectors only for the final $k \cdot r$ candidates. Device reads then scale with $k \cdot r$ instead of $H \cdot 2M$. See [Evaluating Vector Quantization Trade-offs](/posts/evaluating-vector-quantization-trade-offs/).
3. **Disable readahead for random access.** `madvise(MADV_RANDOM)` stops the kernel from turning every 4 KiB miss into a much larger readahead.
4. **Improve locality.** Renumber nodes so graph neighbors sit close together on disk, which raises the chance that one fault serves several reads.

## Takeaways

- HNSW memory is dominated by vectors, not the graph. Size the problem with $B_{\text{graph}}$ before optimizing.
- Memory mapping trades resident memory for page-cache hit rate. It is a latency-tail decision, not a free win.
- The algorithm's access pattern (random, $\approx H \cdot 2M$ reads) is the constraint. Change it with compressed traversal before tuning the OS.
