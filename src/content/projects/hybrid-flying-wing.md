---
title: "Hybrid Flying Wing with Quad-Rotor Assisted VTOL"
description: "At my startup, I led the design and flight testing of a flying wing that could take off vertically, transition to fixed-wing cruise and follow waypoints autonomously."
type: professional
org: "Stealth Startup"
role: "Founder and UAV Engineer"
impact: "Completed an autonomous waypoint loop on the third field test after a vertical takeoff and transition to fixed-wing flight."
startDate: "2018-03"
endDate: "2018-12"
domains:
  - Aerospace Engineering
  - Flight Control
stack:
  - CATIA
  - MATLAB
  - C++
  - ArduPlane
  - Pixhawk
  - Mission Planner
outcomes:
  - "Used flight dynamics simulations to identify a pitch instability and revise the airframe"
  - "Integrated four lift rotors and fixed-wing flight control on one autopilot"
  - "Demonstrated autonomous waypoint flight in the third field test"
tags:
  - uav
  - embedded-systems
  - flight-control
  - simulation
featured: false
draft: false
---

## Overview & TL;DR

I wanted an aircraft that could launch from a small site and spend most of its flight cruising on a wing. At my startup, I built a 5 kg-class flying wing with four lift rotors for vertical takeoff and landing (VTOL) and a separate motor for cruise. The hardest part was getting the same airframe to behave well in both modes.

![Four CATIA views of the flying wing showing the swept wing, winglets and four lift rotors.](../../assets/projects/hybrid-flying-wing-cad.png)

## Problem Statement & Constraints

A flying wing has no separate horizontal tail to damp pitch motion. In my first simulation, a brief control input started a pitch oscillation that grew after the input ended. The design had a positive static margin, yet its response over time was unstable.

Hover put a different constraint on the geometry. I needed the aircraft to hold a level attitude on rotor thrust before the wing could support its weight.

## Role & Ownership

As founder and UAV engineer, I led the airframe design in CATIA, modeled flight dynamics in MATLAB and adapted the ArduPlane firmware on Pixhawk. I took the prototype through manual flights, software-in-the-loop simulation and three field tests.

## Architecture & Key Decisions

```mermaid
flowchart TD
    Plan["Waypoint plan"] --> AP["ArduPlane on Pixhawk"]
    State["Position, attitude and airspeed"] --> AP
    AP -->|"Vertical flight and transition"| Lift["Four lift rotors"]
    AP -->|"Forward flight"| Wing["Cruise motor and elevons"]
    Lift --> Aircraft["Flying wing"]
    Wing --> Aircraft
    Aircraft -->|"Sensor feedback"| State
```

| Decision | Benefit | Trade-off |
| --- | --- | --- |
| Use a flying wing | The main wing also carries the electronics and provides the control surfaces | Pitch stability depends heavily on the wing geometry |
| Separate lift and cruise propulsion | Vertical flight and forward flight can use different propulsion systems | The aircraft carries the lift hardware during cruise |
| Model the airframe before tuning the controller | The simulation exposed unstable motion without autopilot corrections masking it | Flight tests were still necessary to evaluate the assembled aircraft |

## Implementation Highlights

I built longitudinal and lateral state-space models and simulated the response to a brief control input. The lateral motion was manageable, but the pitch response diverged. I revised the rear center section, elevon area and wing sweep, then compared the response with the original design.

I integrated vertical flight and fixed-wing control on one autopilot. Manual tests helped me tune the controller. In software-in-the-loop tests, I checked how the aircraft entered turns and advanced to the next waypoint before flying the route in the field.

## Results & Verification

| Field test | What happened |
| --- | --- |
| 1 · Manual flight | The aircraft tracked roll and pitch commands through banked turns. Crosswinds still exposed limits in yaw control. |
| 2 · Autonomous flight | Vertical takeoff and transition succeeded, but the aircraft stalled in the first turn. Video and inspection traced the loss of forward thrust to a loose propeller fastener. |
| 3 · Autonomous flight | The aircraft transitioned to fixed-wing flight and completed the waypoint loop. |

![Recorded flight path from the third field test showing the completed waypoint loop.](../../assets/projects/hybrid-flying-wing-flight3.png)

*Flight track from the third test at Gwangnaru.*

## Lessons Learned

Static margin answered whether the wing initially tended to return toward equilibrium. The time response showed whether the motion would settle. I needed both to evaluate the design. The second field test exposed a separate limit of the simulator, which assumed the propulsion system would deliver the commanded thrust.

## References

- [Flight test videos](https://www.youtube.com/playlist?list=PLVsE_OuyZRwuUPgHcmrNcrCDu61nC8pMe)
- [Flight dynamics models in MATLAB](https://github.com/tkxkd0159/aerospace/tree/master/Flight%20dynamics)
- [UAV ejection system for emergency avionics recovery](/projects/uav-ejection-system/)
