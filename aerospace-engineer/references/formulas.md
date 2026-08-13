# Formula Reference

All SI unless noted. These are the L0 (analytical) toolbox; for L1+ use XFOIL/AVL/
CalculiX and treat these as cross-checks.

## Aerodynamics

- Dynamic pressure: `q = ½ρV²`
- Lift/drag: `L = q·S·CL`, `D = q·S·CD`, `M = q·S·c̄·CM`
- Induced drag: `CDi = CL²/(π·A·e)` (e = Oswald, 0.75–0.85 clean)
- Total drag: `CD = CD0 + CDi` (+ wave drag above Mcrit)
- 3D lift-slope correction (thin airfoil, swept/tapered wings need AVL):
  `CLα(3D) ≈ CLα(2D)·AR/(AR+2)` with CLα in per-radian; 2D ≈ 2π for thin sections
- Static margin: `SM = (Xnp − Xcg)/MAC` (use MAC for swept wings);
  from AVL: `Xnp = Xref − MAC·dCm/dCL`
- Compressibility: Prandtl–Glauert `CLα(M) = CLα(0)/√(1−M²)` (thin-airfoil limit)
- Mach: `M = V/a`

## Performance

- Breguet range (jet): `R = (V/c_t)·(L/D)·ln(W0/W1)`, c_t = TSFC in (N/s)/N (≈ g/(kN·s)/1000)
  - Typical cruise TSFC: turbofan 15–20 g/(kN·s) (0.55–0.70 lb/(lbf·h))
- Endurance (jet): `E = (1/c_t)·(L/D)·ln(W0/W1)`
- Propeller range: `R = (η_p/c_p)·(L/D)·ln(W0/W1)` with c_p power SFC;
  η_p ≈ 0.75–0.85
- Static thrust (prop, ideal): `T = P^(2/3)·(2ρA)^(1/3)·η`
- Climb: `ROC = V·sinγ`, `sinγ = (T−D)/W`
- Stall speed: `Vs = √(2W/(ρ·S·CLmax))`; maneuvering speed `Va = Vs·√n`
- Takeoff/landing distance: empirical per class — state assumptions, don't over-precision.

## Structures

- Bending: `σ = M·c/I`; shear: `τ = V·Q/(I·t)` (beams), `q = VQ/I` (thin-walled)
- Torsion (closed thin wall): `τ = T/(2·A·t)`, A = enclosed area
- Euler buckling: `Pcr = π²EI/(KL)²` (K = 1 pinned-pinned, 0.5 fixed-fixed, 2 cantilever)
- Johnson (short columns): `Pcr = A·(Fcy − (Fcy·L/(2π·K·r))²·... )` — use handbook form;
  transition at slenderness where Euler = Fcy/2
- Panel buckling (flat plate, simply supported): `σcr = k·π²E/(12(1−ν²))·(t/b)²`,
  k ≈ 4 (edges simply supported), 6.98 (clamped)
- Margin of safety: `MS = Ftu/(FoS·σ_applied) − 1`; bearing: `MS = Fbru/(FoS·σ_br) − 1`;
  yield check uses Fty with yield FoS
- Skin-stringer panel: effective width (Von Kármán): `be/t = 1.9·√(E/σ)`
- Pressure vessel: hoop `σ = p·r/t`, longitudinal `σ = p·r/(2t)`

## Thermal

- Flat plate, laminar: `Nu_L = 0.664·Re^0.5·Pr^1/3`; turbulent: `Nu_L = 0.037·Re^0.8·Pr^1/3`;
  `h = Nu·k/L` (air Pr ≈ 0.71)
- Recovery temperature: `Tr = T∞·(1 + r·(γ−1)/2·M²)`, r ≈ √Pr (laminar, 0.85),
  r ≈ Pr^1/3 (turbulent, 0.89)
- Radiation: `q = ε·σ·T⁴`, σ = 5.67e-8 W/(m²·K⁴)
- Conduction: `q = k·A·ΔT/L`; transient lumped-cap: `T(t) = T∞ + (T0−T∞)·exp(−hA/(mc)t)`
- Sutton–Graves stagnation heating (entry): `q̇ = 1.74e-4·√(ρ/rn)·V³` (W/m², SI);
  peak heating at ~50–70 km for LEO entries
- 1D nodal network: solve steady-state K·T = Q with conduction/convection/radiation
  terms per node; check max temp vs material max service from
  `references/materials.md`

## Propulsion

- Ideal rocket: `Δv = Isp·g0·ln(m0/mf)`; `g0 = 9.80665`
- Thrust: `F = ṁ·Ve + (Pe − Pa)·Ae`
- Nozzle exit velocity (ideal, isentropic):
  `Ve = √(2γ/(γ−1)·R·Tc·(1 − (Pe/Pc)^((γ−1)/γ)))`
- Area–Mach relation (nozzle sizing): solve
  `(Ae/At)² = (1/M²)·[(2/(γ+1))·(1 + (γ−1)/2·M²)]^((γ+1)/(γ−1))`
- Choked throat: `ṁ = Pc·At·√(γ/(R·Tc))·(2/(γ+1))^((γ+1)/(2(γ−1)))`
- Chamber properties: γ ≈ 1.2 typical hot products; C* = √(R·Tc)/Γ with
  Γ = √γ·(2/(γ+1))^((γ+1)/(2(γ−1)))
- Delta-v budget (LEO): total 9.3–10.0 km/s = orbital 7.8 + gravity 1.2–1.8 +
  drag 0.05–0.3 + steering 0.1–0.3 + margin
- Propeller actuator disk: `T = 2ρA·V_d·(V_j − V_0)` (ideal, V_d = disk velocity)
- Breguet forms: see Performance section

## Stability & Control (small-disturbance)

- Phugoid: `ω_p ≈ √2·g/U` (period ≈ √2·π·U/g), lightly damped
- Short period (approx): `ω_sp² ≈ −(Mα + Mq·Zα)` per-second derivatives,
  must be positive and well damped
- Dutch roll: `ω_dr² ≈ Nβ'` (per-second yaw derivative); require ζ_dr ≥ 0.02 typical
- Spiral: require time-to-double ≥ 20 s (else dihedral/washout fix)
- Static margin gates: fixed-wing 5–15% MAC; rocket 1.5–2.5 calibers at launch,
  ≥ 1 caliber at burnout (Barrowman Cp)
- Barrowman: Cp = Σ(Cn·X)/ΣCn over components (nose, body, fins) — implement for
  amateur rockets; fin contribution with interference factor 0.5
- Control sizing: elevator power Cmδ ≥ needed trim range; aileron roll rate
  `p = 2V/(S·b)·CLδa·δa`-class estimate; state assumptions

## Weight Estimation (Class II)

- Empirical component weights (Raymer/Nicolai style) as functions of W/S, T/W, AR, sweep.
- Convergence loop: guess W0 → component weights → W_new → iterate.
- Always tabulate: structure, propulsion, systems, payload, fuel fractions; compare
  fuel fraction to Breguet requirement.
