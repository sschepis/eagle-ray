# Driving philosophy — the Blackbird principle

All turbine/rotor devices in this project are designed around one fundamental effect, the same one that lets the Blackbird cart travel directly downwind faster than the wind:

**Work is never extracted from a level (pressure, velocity, temperature) — only from a gradient between two reservoirs. A machine that mechanically couples itself to BOTH reservoirs at once can extract more of that gradient than single-medium intuition allows.**

Examples of the two-reservoir coupling:
- Blackbird: air vs. ground shear, coupled through geared wheels + propeller.
- Vacuum/implosion turbine concept: atmosphere vs. swirl-evacuated vortex core (centrifugal field maintains the low-pressure reservoir; in water, cavitation at ~2.3 kPa abs is the floor).
- Newcomen/steam condensers: atmosphere vs. condensation-collapsed vapor.

Design implication for every stage/rotor we build: identify the two reservoirs, then design the geometry (swirl, phase offsets, staged coupling) to bridge them mechanically rather than dissipatively. "Free lunch" appearances always resolve to a second reservoir — find it and couple to it.

Relevant files: superq-pathway-simulator.html (compression + implosion modes), ring-whistle-toy.html, egg/torus/ring turbine generators.

The full framework — two-reservoir principle, container↔eigenmode helix, primes-as-spectra, observation-as-imported-coherence — lives in philosophy.md. Read it when making design decisions.
