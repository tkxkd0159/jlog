---
title: "Measuring the Degree of Decentralization of Blockchain"
description: "I developed two indices to compare the concentration of block production and the geographic distribution of full nodes in Bitcoin and Ethereum."
type: personal
org: "Personal"
role: "Metric Designer and First Author"
impact: "Showed how a network with nodes in many countries can still concentrate block production in a few mining pools."
startDate: "2020-09"
endDate: "2020-12"
domains:
  - Distributed Systems
  - Network Measurement
stack:
  - Lorenz curves
  - Geographic dispersion
outcomes:
  - "Measured mining concentration and geographic diversity separately"
  - "Reported geographic diversity scores of 0.3276 for Bitcoin and 0.3010 for Ethereum in the study sample"
  - "Published the results with my coauthors in ICT Express in 2021"
tags:
  - blockchain
  - decentralization
  - distributed-systems
featured: false
draft: false
---

## Overview & TL;DR

A mining pool can produce a large share of a network’s blocks while thousands of full nodes verify them from different countries. Counting nodes alone tells a user little about who can delay a transaction.

I developed two decentralization quotients (DQ) and applied them with my coauthors to Bitcoin and Ethereum. One measures the concentration of block production. The other measures how widely full nodes are distributed across countries.

## Problem Statement & Constraints

We wanted to compare two risks a user faces. A small group of block producers might have enough influence to exclude transactions. Separately, an outage in one country might affect a large share of the network’s visible nodes. Combining those risks into a single score would require a judgment about how much one should offset the other.

## Role & Ownership

I designed the metrics and led the paper as first author. My coauthors and I evaluated the two networks using mining shares and full-node counts by country. Both networks used proof of work during the study.

## Architecture & Key Decisions

```mermaid
flowchart TD
    Network["Network observations"] --> Mining["Share of hash power by pool"]
    Network --> Nodes["Full nodes by country"]
    Mining --> Curve["Cumulative shares on a Lorenz curve"]
    Curve --> CR["Censorship resistance index"]
    Nodes --> Spread["Country coverage and variation in node counts"]
    Spread --> Geo["Geographic diversity index"]
```

| Choice | What it captures | What it leaves open |
| --- | --- | --- |
| Group hash power by mining pool | Concentration of influence over block production | Miners can change pools, and pool shares alone cannot establish censorship |
| Combine country coverage with the variation in node counts | The difference between a broad, balanced distribution and one dominated by a few countries | Nodes in different countries may share an operator or hosting provider |
| Report two indices | A reader can inspect each source of concentration | The results give no single overall ranking |

## Implementation Highlights

For the **censorship resistance index** $DQ_{cr}$, I sorted producers by their share of hash power and plotted the cumulative share against the cumulative fraction of producers. The farther the Lorenz curve falls below the equal-share line, the more production is concentrated. We also formulated a stake-based version for proof of stake.

For **geographic diversity** $DQ_{geo}$, I combined logarithmic country coverage with the standard deviation of full-node counts across countries. I normalized the result against two reference distributions, one with all nodes in a single country and one with nodes spread uniformly across all countries.

## Results & Verification

![World maps of full-node counts in the study, with the densest regions in the United States and Europe for both networks.](../../assets/projects/blockchain-dq-choropleth.png)

*Full-node counts by country for Bitcoin (top) and Ethereum (bottom), from [our ICT Express paper](https://doi.org/10.1016/j.icte.2021.08.008). Each map has its own scale.*

| Network in the study | Geographic diversity on a 0–1 scale |
| --- | ---: |
| Bitcoin | 0.3276 |
| Ethereum | 0.3010 |

Bitcoin scored slightly higher on geographic diversity in this sample. Both networks showed substantial concentration of hash power in mining pools. The mining data predates Ethereum’s move to proof of stake, so it tells us little about the concentration of today’s validator set.

## Lessons Learned

The unit of measurement matters. A machine, a mining pool and an independent operator answer different questions about control. If I repeated the study, I would group nodes by hosting provider alongside country to see how much infrastructure they share across borders.

## References

- [DQ: Two approaches to measure the degree of decentralization of blockchain](https://doi.org/10.1016/j.icte.2021.08.008), *ICT Express* 7(3), 278–282 (2021)
- [Publication record and coauthors](/contributions/#publications)
