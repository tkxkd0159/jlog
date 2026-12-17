---
title: "UAV Ejection System for Emergency Avionics Recovery"
description: "I built a detachable avionics module that could descend under its own parachute and transmit its location to a ground station after separation."
type: personal
org: "Personal"
role: "Embedded Systems and Ground Station Developer"
impact: "Recovered the avionics intact in a flight test. The module landed 12 seconds after it separated from the aircraft."
startDate: "2018-08"
endDate: "2019-01"
domains:
  - Embedded Systems
  - Flight Testing
stack:
  - C++
  - C#
  - Arduino Mega
  - GPS
  - XBee
outcomes:
  - "Kept position and attitude telemetry available after the module separated"
  - "Tracked the module through a 12-second parachute descent and recovered it intact"
  - "Published the design with my coauthors at ICNGC 2020"
tags:
  - embedded-systems
  - uav
  - fault-tolerance
featured: false
draft: false
---

## Overview & TL;DR

If an aircraft becomes unrecoverable, which parts can still make it back? I designed a detachable module for the flight computer, sensors, radio and battery. It carried its own parachute and kept reporting its position after it separated from the airframe.

## Problem Statement & Constraints

A parachute sized for the whole aircraft has to support the airframe, motor and propulsion battery. The electronics I wanted to recover weighed only a fraction of that. Recovering them separately reduced the mass under the parachute, but it also left the airframe without its flight computer. An unnecessary release could turn a recoverable flight into a loss.

## Role & Ownership

I designed the recovery system, wrote the embedded C++ software and built the C# ground station. I integrated the sensors, radio and independent power supply into the module and tested the complete system in flight.

## Architecture & Key Decisions

```mermaid
flowchart TD
    Sensors["Position and attitude sensors"] --> Controller["Flight computer"]
    Power["Module battery"] --> Controller
    Power --> Radio["Telemetry radio"]
    Controller --> Recovery["Module release and parachute"]
    Controller --> Radio
    Radio --> Station["Ground station"]
    Station --> Map["Flight path and landing location"]
```

| Decision | Benefit | Trade-off |
| --- | --- | --- |
| Recover the electronics as one module | The parachute carries less mass | The remaining airframe needs a separate safety plan |
| Keep power, positioning and radio in the module | The ground station can follow the descent | The module carries its own battery |
| Evaluate a sequence of readings | Brief disturbances have less influence on a release decision | Waiting for more evidence consumes time and altitude |

## Implementation Highlights

I treated recovery as a last resort. The controller tracked whether the aircraft was regaining control and filtered short-lived sensor excursions before making a release decision. The distinction mattered because an unusual attitude can be part of a normal maneuver.

I also designed a 28-byte telemetry frame carrying position, GPS precision and attitude. The same ground station could display the flight path before separation and follow the electronics afterward.

![The C# ground station plots the recorded track alongside position, GPS precision and attitude readings.](../../assets/projects/uav-ejection-gcs.png)

## Results & Verification

During a controlled test on a **1.9 kg fixed-wing aircraft**, the module separated 23 seconds after takeoff. It landed under its parachute **12 seconds later**, and we recovered the avionics intact. The test aircraft had an independent radio-control override so the pilot could retrieve it as well.

That flight demonstrated separation, descent and recovery together. A single successful demonstration cannot establish a false-release rate across flight conditions.

## Lessons Learned

Drawing the boundary around the recoverable electronics changed the whole design. The tracker was useful only if its power supply, positioning sensor and radio stayed together all the way to the ground.

## References

- [UAV ejection system source code](https://github.com/tkxkd0159/UAV-Ejection-System)
- [Avionics recovery demonstration, December 2018](https://www.youtube.com/watch?v=J0n0Ir-r2Rw)
- [Expulsing UAV’s Core-System in Emergency Circumstances](https://wine.korea.ac.kr/publications), ICNGC 2020
