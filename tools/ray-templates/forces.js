// {{NAME}} — forces: pure (spec, state) → { force, moment, fidelity }
export function forces(spec, state) {
    return { force: [0, 0, 0], moment: [0, 0, 0], fidelity: 'L0' };
}
