# ISA Standard Atmosphere (1976) — Quick Tables

Constants: γ = 1.4, R = 287.05 J/(kg·K), g0 = 9.80665 m/s², μ_ref = 1.716e-5 Pa·s at
273.15 K, Sutherland constant S = 110.4 K.

## Key Altitudes (geopotential)

| h (km) | T (K) | P (Pa) | ρ (kg/m³) | a (m/s) |
|---|---|---|---|---|
| 0 | 288.15 | 101325 | 1.2250 | 340.3 |
| 1 | 281.65 | 89875 | 1.1117 | 336.4 |
| 2 | 275.15 | 79495 | 1.0065 | 332.5 |
| 3 | 268.65 | 70109 | 0.9091 | 328.6 |
| 5 | 255.65 | 54020 | 0.7361 | 320.5 |
| 8 | 236.15 | 35652 | 0.5258 | 308.1 |
| 10 | 223.15 | 26499 | 0.4135 | 299.5 |
| 11 | 216.65 | 22632 | 0.3639 | 295.1 |
| 15 | 216.65 | 12112 | 0.1948 | 295.1 |
| 20 | 216.65 | 5475 | 0.0880 | 295.1 |
| 25 | 221.55 | 2549 | 0.0401 | 298.4 |
| 30 | 226.65 | 1197 | 0.0184 | 301.8 |
| 40 | 251.05 | 287 | 0.0040 | 317.6 |
| 50 | 270.65 | 80 | 0.0010 | 329.8 |

## Layer Structure

| Layer | Altitude (km) | Temperature profile |
|---|---|---|
| Troposphere | 0–11 | T = 288.15 − 6.5·h (K) |
| Tropopause | 11–20 | T = 216.65 K |
| Stratosphere 1 | 20–32 | T = 216.65 + 1.0·(h−20) |
| Stratosphere 2 | 32–47 | T = 228.65 + 2.8·(h−32) |
| Stratopause | 47–51 | T = 270.65 K |
| Mesosphere | 51–71 | T = 270.65 − 2.8·(h−51) |

## Pressure & Density Formulas

- Troposphere (0–11 km):
  `P = P0·(1 − L·h/T0)^(g0/(R·L))`, `ρ = P/(R·T)`, L = 0.0065 K/m
- Isothermal layers (11–20, 47–51 km):
  `P = P_base·exp(−g0·(h−h_base)/(R·T_base))`

## Air Properties

- Speed of sound: `a = √(γ·R·T)`
- Dynamic viscosity (Sutherland): `μ = 1.716e-5·(T/273.15)^1.5·(273.15+110.4)/(T+110.4)`
  — at sea level μ ≈ 1.789e-5 Pa·s
- Kinematic viscosity: `ν = μ/ρ`
- Reynolds number per meter: `Re/m = ρ·V/μ`

## Off-Standard Conditions

- Hot day: +15 °C delta at sea level; cold day: −15 °C. High/hot derates propulsion
  and increases takeoff distance — recompute ρ and a for the profile.
