---
# SAMPLE CONTENT — the memory model is analytical; fill the results table with your own measurements.
title: "Evaluating Vector Quantization Trade-offs"
description: "Memory, recall, and latency trade-offs of FP16, int8 scalar, product, and binary quantization, with an analytical memory model and a reproducible Faiss harness."
pubDatetime: 2026-10-14T00:00:00Z
updatedDatetime: 2026-12-02T00:00:00Z
type: benchmark
tags:
  - vector-search
  - quantization
  - faiss
featured: true
draft: false
---

At a fixed memory budget, which quantization scheme buys the most recall per byte, and what does it cost to win the lost recall back with full-precision rescoring? This post sets up the analytical model first, then the harness that measures it.

## Schemes under test

For a $d$-dimensional float32 vector $x$:

- **FP16** halves storage by rounding each component. Error is negligible for normalized embeddings.
- **SQ8 (scalar, 8-bit)** maps each dimension affinely onto 256 levels:
  $$
  \hat{x}_j = \min_j + \frac{q_j}{255}\left(\max_j - \min_j\right), \qquad q_j \in \{0, \dots, 255\}
  $$
- **PQ (product quantization)** splits $x$ into $M$ sub-vectors of $d/M$ dims and replaces each with the id of its nearest of $k^* = 2^b$ centroids. Distances use asymmetric distance computation (ADC) against a per-query lookup table:
  $$
  \tilde{d}(q, x)^2 = \sum_{m=1}^{M} \left\lVert q^{(m)} - c^{(m)}_{i_m(x)} \right\rVert^2
  $$
  Building the table costs $O(k^* d)$ once per query. After that, each candidate costs $M$ table lookups instead of $d$ multiply-adds.
- **Binary (1-bit)** keeps $\operatorname{sign}(x_j)$ and compares with Hamming distance via `popcount`.

## Memory model

Bytes per vector for $d = 768$, ignoring index structure overhead:

| Scheme            | Bytes / vector | Compression | 100M vectors |
| ----------------- | -------------: | ----------: | -----------: |
| FP32 (baseline)   |    $4d = 3072$ |          1× |     307.2 GB |
| FP16              |    $2d = 1536$ |          2× |     153.6 GB |
| SQ8               |      $d = 768$ |          4× |      76.8 GB |
| PQ, $M=96$, $b=8$ |    $Mb/8 = 96$ |         32× |       9.6 GB |
| PQ, $M=48$, $b=8$ |           $48$ |         64× |       4.8 GB |
| Binary            |     $d/8 = 96$ |         32× |       9.6 GB |

PQ codebooks add $k^* \cdot d \cdot 4 = 256 \cdot 768 \cdot 4 \approx 0.79$ MB in total, which is negligible. HNSW adds about $4(2M_{\text{hnsw}} + 1)$ bytes per vector on top. That overhead matters once the vectors shrink, because at PQ48 the graph is larger than the codes.

```mermaid
xychart-beta
  title "Bytes per vector (d = 768)"
  x-axis ["FP32", "FP16", "SQ8", "PQ96", "PQ48", "Binary"]
  y-axis "bytes" 0 --> 3200
  bar [3072, 1536, 768, 96, 48, 96]
```

## Metric: recall with rescoring

$$
\operatorname{Recall@}k = \frac{\left|\,\mathcal{R}_k(q) \cap \mathcal{G}_k(q)\,\right|}{k}
$$

where $\mathcal{R}_k$ is the returned set and $\mathcal{G}_k$ is the exact top-$k$. With **oversampling factor** $r$, the compressed index returns $k \cdot r$ candidates, which are rescored with full-precision vectors. Rescoring reads $k \cdot r \cdot 4d$ bytes per query. For $k = 10$, $r = 4$, and $d = 768$, that is 120 KiB. It is cheap from RAM and dominant from disk.

## Harness

```python title="bench/quantization.py" collapse={1-11} {28-31}
import argparse
import time

import faiss
import numpy as np


def load_vecs(path: str, dtype: str) -> np.ndarray:
    a = np.fromfile(path, dtype="int32")
    d = a[0]
    return a.reshape(-1, d + 1)[:, 1:].copy().view(dtype)


FACTORY = {
    "fp32": "HNSW32,Flat",
    "fp16": "HNSW32,SQfp16",
    "sq8": "HNSW32,SQ8",
    "pq96": "HNSW32,PQ96x8",
}


def recall_at_k(found: np.ndarray, truth: np.ndarray, k: int) -> float:
    hits = sum(len(set(f[:k]) & set(t[:k])) for f, t in zip(found, truth))
    return hits / (k * len(found))


def run(index: faiss.Index, xq: np.ndarray, gt: np.ndarray, k: int, ef: int):
    faiss.ParameterSpace().set_index_parameter(index, "efSearch", ef)
    t0 = time.perf_counter()
    _, found = index.search(xq, k)
    qps = len(xq) / (time.perf_counter() - t0)
    return recall_at_k(found, gt, k), qps


# main(): parse args, train/add each scheme, sweep efSearch, print CSV.
```

```bash
python bench/quantization.py \
  --base base.fvecs --queries query.fvecs --gt groundtruth.ivecs \
  --schemes fp32 fp16 sq8 pq96 --k 10 --ef 16 32 64 128 256
```

Reproducibility checklist: pin the Faiss version and BLAS backend, set `OMP_NUM_THREADS`, warm up before timing, and report the median of at least five runs.

## Results

<!-- TODO: replace with measured values. Keep the hardware and dataset line. -->

_Hardware, dataset, and Faiss version go here._

| Scheme | Bytes / vector | Recall@10 (no rescoring) | Recall@10 ($r=4$) | QPS @ ef=64 |
| ------ | -------------: | -----------------------: | ----------------: | ----------: |
| FP32   |           3072 |                        — |                 — |           — |
| FP16   |           1536 |                        — |                 — |           — |
| SQ8    |            768 |                        — |                 — |           — |
| PQ96   |             96 |                        — |                 — |           — |

## How to read the results

- **The comparison that matters is iso-memory, not iso-scheme.** At a fixed RAM budget, a compressed index can hold more vectors per node or use a larger `efSearch`, and either can outweigh its quantization error.
- **Rescoring changes the ranking of schemes.** Without it, coarse codes lose noticeable recall. With a modest $r$, most of that loss is usually recovered, so the question becomes where the full-precision vectors live.
- **Distance cost is not proportional to bytes.** ADC lookups and `popcount` have different throughput profiles from SIMD float math. Measure QPS. Do not infer it from compression ratios.
