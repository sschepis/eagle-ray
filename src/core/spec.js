// Single versioned DeviceSpec schema covering both legacy apps:
// eagle-ray (airframe) + kenodyne (motor), plus mission and environment groups.
// Provides dot-path access, bounds, validation, JSON-Schema output, and legacy-save migration.

export const SPEC_VERSION = 1;

const GROUP_NAMES = ['airframe', 'motor', 'mission', 'environment'];

const E = (path, type, def, min, max, step, unit, help, extra) => {
    const e = { path, type, default: def, unit: unit || '', help, ...(extra || {}) };
    if (type === 'number') { e.min = min; e.max = max; e.step = step; }
    return e;
};

export const SCHEMA = {
    specVersion: SPEC_VERSION,
    groups: {
        airframe: [
            E('dp', 'number', 3000, 200, 4000, 50, 'Pa', 'Core depression the duct system maintains'),
            E('balance', 'number', 1.35, 0.2, 2.5, 0.05, '\u00d7', 'Lift-to-weight balance factor'),
            E('vAir', 'number', 18, 0, 60, 1, 'm/s', 'Airspeed'),
            E('massG', 'number', 1550, 200, 3000, 5, 'g', 'Airframe mass'),
            E('span', 'number', 500, 120, 900, 10, 'mm', 'Wingspan'),
            E('chord', 'number', 180, 60, 500, 10, 'mm', 'Root chord'),
            E('cgBelow', 'number', 95, 60, 140, 2, 'mm', 'CG position aft of the nose'),
            E('tc', 'number', 17.5, 3, 20, 0.5, '%', 'Max half-thickness, % of local chord'),
            E('leFull', 'number', 74, 0, 100, 2, '%', 'LE bluntness: 0 knife edge, 100 round nose'),
            E('n', 'number', 2, 2, 6, 1, '', 'Port stations per side'),
            E('portOpen', 'number', 100, 0, 100, 5, '%', 'Port opening fraction'),
            E('ccGain', 'number', 22, 4, 45, 1, '', 'Circulation-control gain'),
            E('annot', 'boolean', false, null, null, null, '', 'Force arrows + CG marker (analysis only)'),
            E('motorLen', 'number', 74, 45, 220, 2, 'mm', 'Motor barrel length'),
            E('podDrop', 'number', 6, 0, 25, 1, 'mm', 'Central pod depth below the camber'),
            E('podR', 'number', 24, 12, 32, 1, 'mm', 'Central pod maximum radius'),
            E('podWall', 'number', 2, 1.2, 3, 0.2, 'mm', 'Central pod wall thickness'),
            E('podMidT', 'number', 0.42, 0.2, 0.6, 0.02, '\u00d7L', 'Max-section station along the pod length'),
            E('podNoseF', 'number', 1, 0.5, 1.5, 0.05, '', 'Pod nose fullness (1 = classic, higher = fuller)'),
            E('podTailR', 'number', 0.75, 0.5, 1, 0.05, '\u00d7r', 'Pod tail-end radius, fraction of max'),
            E('podKeel', 'number', 0, 0, 8, 1, 'mm', 'Ventral keel blade depth (0 = none)'),
            E('fuselageSel', 'string', 'standard', null, null, null, '', 'Center fuselage package (swappable pod)', { enum: ['slim', 'standard', 'sensor', 'endurance'] }),
            E('elevonDef', 'number', 0, -25, 25, 1, '\u00b0', 'Elevon deflection (TE down positive)'),
            E('camTilt', 'number', 15, 0, 30, 5, '\u00b0', 'Chin camera tilt'),
            E('motorPos', 'number', -25, -50, 180, 2, 'mm', 'Motor position (+ = aft of the root TE)'),
            E('motorDrop', 'number', 31, 0, 60, 1, 'mm', 'Engine axis below the root centreline (belly pod)'),
            E('tailLen', 'number', 110, 40, 220, 5, 'mm', 'Tail length'),
            E('tailW', 'number', 22, 8, 60, 2, 'mm', 'Tail width'),
            E('tailDef', 'number', 8, 0, 30, 1, '\u00b0', 'Tail deflection'),
            E('tailAz', 'number', 0, 0, 240, 10, '\u00b0', 'Tail azimuth'),
            E('ghost', 'boolean', false, null, null, null, '', 'Ghost mode (see-through skin)'),
        ],
        motor: [
            E('bodyL', 'number', 150, 60, 420, 2, 'mm', 'Body length'),
            E('rMax', 'number', 40, 8, 110, 0.5, 'mm', 'Body max radius'),
            E('wall', 'number', 1.2, 0.8, 2.4, 0.1, 'mm', 'Wall thickness'),
            E('noseP', 'number', 1.35, 1.0, 1.8, 0.05, '', 'Nose fullness exponent'),
            E('slotZ', 'number', 48, 30, 160, 1, 'mm', 'Side slot axial position'),
            E('slotGap', 'number', 6, 4, 20, 0.5, 'mm', 'Slot gap width'),
            E('strutN', 'number', 3, 3, 7, 1, '', 'Strut count'),
            E('strutT', 'number', 2.2, 1.8, 5, 0.1, 'mm', 'Strut thickness'),
            E('strutH', 'number', 12, 8, 40, 1, 'mm', 'Strut height'),
            E('ductD', 'number', 58, 48, 175, 1, 'mm', 'Duct diameter'),
            E('throatD', 'number', 32, 22, 150, 1, 'mm', 'Throat diameter'),
            E('coneH', 'number', 18, 10, 60, 1, 'mm', 'Exhaust cone height'),
            E('shaftFit', 'number', 0.00, -0.1, 0.4, 0.01, 'mm', 'Rotor shaft bore fit allowance'),
            E('motorD', 'number', 55, 6, 70, 0.1, 'mm', 'Motor can diameter'),
            E('motorL', 'number', 20.3, 6, 40, 1, 'mm', 'Motor can length'),
            E('motorShaftL', 'number', 5, 3, 12, 0.5, 'mm', 'Motor shaft length'),
            E('hubWall', 'number', 2.5, 0.5, 12.5, 0.12, 'mm', 'Rotor hub wall thickness'),
            E('fitClear', 'number', 0.3, 0.06, 1.5, 0.0144, 'mm', 'Rotor fit clearance'),
            E('shaftD', 'number', 1.0, 0.8, 4, 0.01, 'mm', 'Shaft diameter'),
            E('mountStyle', 'string', 'cross', null, null, null, '', 'Motor mount style'),
            E('motorSel', 'string', 'coreless8520', null, null, null, '', 'Selected nose motor catalogue id'),
            E('mountBC', 'number', 6.6, 4, 16, 0.1, 'mm', 'Mount bolt circle diameter'),
            E('mountHole', 'number', 1.6, 1.2, 3.6, 0.1, 'mm', 'Mount screw hole diameter'),
            E('bossD', 'number', 4.6, 3, 10, 0.1, 'mm', 'Mount boss diameter'),
            E('baseD', 'number', 9.2, 1.84, 46, 0.4416, 'mm', 'Motor base diameter'),
            E('motorTotalH', 'number', 25.3, 5.06, 126.5, 1.2144, 'mm', 'Motor total height'),
            E('dimTier', 'string', 'estimated', null, null, null, '', 'Dimension confidence tier'),
            E('dimSrc', 'string', 'catalogue estimate \u2014 no drawing in MOTOR_DIMS yet', null, null, null, '', 'Dimension source note'),
            E('powerW', 'number', 10, 3, 1200, 1, 'W', 'Power budget'),
            E('payloadG', 'number', 10, 5, 260, 5, 'g', 'Payload mass'),
            E('vaseMode', 'boolean', true, null, null, null, '', 'Vase-mode printing'),
            E('kv', 'number', 1000, 500, 32000, 100, '', 'Motor KV'),
            E('battV', 'number', 11.1, 3.7, 16.8, 0.1, 'V', 'Battery voltage'),
            E('rotorType', 'string', 'regen', null, null, null, '', 'Rotor type'),
            E('vaneT', 'number', 1.6, 0.8, 4, 0.1, 'mm', 'Blade thickness'),
            E('impTipD', 'number', 46, 16, 150, 1, 'mm', 'Rotor envelope diameter'),
            E('impBladeN', 'number', 5, 2, 13, 1, '', 'Nose blade count'),
            E('impBeta', 'number', 28, 18, 45, 1, '\u00b0', 'Blade beta angle'),
            E('impB2', 'number', 5, 3, 15, 0.5, 'mm', 'Impeller exit height'),
            E('impRpm', 'number', 8500, 3000, 45000, 500, '', 'Nose rotor RPM'),
            E('crownStages', 'number', 3, 1, 5, 1, '', 'Nested crown shells'),
            E('crownExt', 'number', 12, 0, 90, 2, 'mm', 'Screw tail extension'),
            E('crownWrap', 'number', 70, 30, 720, 10, '\u00b0', 'Screw wrap angle'),
            E('eggClear', 'number', 0.8, 0.4, 2, 0.1, 'mm', 'Stern screw tip clearance'),
            E('domeFit', 'number', 0.35, 0.2, 0.8, 0.05, 'mm', 'Nose-cap bayonet radial clearance'),
            E('outrunner', 'boolean', false, null, null, null, '', 'Outrunner motor'),
            E('cutaway', 'boolean', false, null, null, null, '', 'Cutaway view'),
            E('flowOn', 'boolean', false, null, null, null, '', 'Airflow preview'),
            E('flowSeen', 'boolean', true, null, null, null, '', 'Flow preview seen flag'),
            E('rotorLed', 'boolean', true, null, null, null, '', 'Rotor-led sizing'),
            E('parcels', 'number', 350, 100, 800, 25, '', 'Airflow parcel count'),
            E('optIters', 'number', 1000, 200, 10000, 200, '', 'Optimizer iterations'),
            E('minSuction', 'number', 0, 0, 60, 5, '%', 'Optimizer min suction'),
            E('twTarget', 'number', 1.25, 1, 2, 0.05, '', 'Optimizer T/W target'),
            E('optGoal', 'string', 'tw', null, null, null, '', 'Optimizer goal'),
            E('winTarget', 'number', 12, 4, 40, 1, 'm/s', 'Optimizer window target speed'),
            E('breakRings', 'boolean', true, null, null, null, '', 'Break-away support rings'),
            E('explode', 'number', 0, 0, 1, 0.01, '', 'Exploded view amount'),
            E('augOn', 'boolean', false, null, null, null, '', 'Ejector augmentor'),
            E('augD', 'number', 48, 30, 160, 1, 'mm', 'Augmentor exit diameter'),
            E('augLen', 'number', 30, 10, 80, 1, 'mm', 'Augmentor length'),
            E('mat', 'string', 'pla-cf', null, null, null, '', 'Print material'),
            E('sternOn', 'boolean', true, null, null, null, '', 'Stern turbine stage enabled'),
            E('sternSel', 'string', 'auto', null, null, null, '', 'Selected stern can id'),
            E('sternFill', 'boolean', false, null, null, null, '', 'Stern fill flag'),
            E('sternMotorD', 'number', 15.5, 8, 26, 0.1, 'mm', 'Stern can diameter'),
            E('sternMotorL', 'number', 13.5, 6, 30, 0.5, 'mm', 'Stern can length'),
            E('sternTipD', 'number', 34, 20, 120, 1, 'mm', 'Stern rotor diameter'),
            E('sternBladeN', 'number', 7, 2, 11, 1, '', 'Stern blade count'),
            E('sternRpm', 'number', 0, 0, 60000, 500, '', 'Stern RPM (0 = matched)'),
            E('sternKv', 'number', 5000, 500, 22000, 250, '', 'Stern KV'),
            E('scoopR', 'number', 0, 0, 40, 1, 'mm', 'Ram scoop flare'),
            E('scoopH', 'number', 7, 3, 25, 0.5, 'mm', 'Ram scoop rise'),
            E('vFwd', 'number', 0, 0, 60, 1, 'm/s', 'Tunnel speed'),
            E('ramA', 'number', 0, 0, 40000, 250, 'mm\u00b2', 'Airframe feed area'),
            E('airframeG', 'number', 0, 0, 400, 5, 'g', 'Airframe mass share'),
            E('ramEta', 'number', 0.7, 0.3, 0.95, 0.05, '', 'Feed duct efficiency'),
            E('simOn', 'boolean', false, null, null, null, '', 'Bench sim enabled'),
            E('simThrottle', 'number', 0, 0, 100, 1, '%', 'Sim throttle'),
            E('simEta', 'number', 0.62, 0.15, 0.95, 0.01, '', 'Sim motor efficiency'),
            E('simCd', 'number', 0.9, 0.05, 2.5, 0.05, '', 'Sim body drag coefficient'),
            E('simGust', 'number', 0, 0, 12, 0.5, 'm/s', 'Sim gust amplitude'),
            E('simGustT', 'number', 4, 0.5, 15, 0.5, 's', 'Sim gust period'),
            E('simTunnel', 'boolean', false, null, null, null, '', 'Sim tunnel mode'),
            E('simSternDrive', 'number', 0, -0.9, 1.5, 0.05, '', 'Sim stern drive (brake\u2194drive)'),
            E('simBeatK', 'number', 0.3, 0, 0.95, 0.05, '', 'Sim beat coupling'),
        ],
        mission: [
            E('airspeed', 'number', 18, 0, 40, 1, 'm/s', 'Flight airspeed'),
            E('alt', 'number', 0, 0, 5000, 50, 'm', 'Altitude'),
            E('payloadG', 'number', 10, 0, 200, 2, 'g', 'Payload mass'),
            E('cruise', 'boolean', false, null, null, null, '', 'Cruise mode'),
        ],
        environment: [
            E('atmosphere', 'string', 'isa', null, null, null, '', 'Atmosphere model', { enum: ['isa'] }),
            E('tempOffsetC', 'number', 0, -30, 30, 0.6, '\u00b0', 'Temperature offset from ISA (\u00b0C)'),
            E('gust', 'number', 0, 0, 10, 0.1, 'm/s', 'Gust amplitude'),
            E('gustPeriod', 'number', 4, 0, 20, 0.2, 's', 'Gust period'),
        ],
    },
};

/** @returns {object} a fresh DeviceSpec populated with schema defaults */
export function defaults() {
    const spec = { specVersion: SPEC_VERSION };
    for (const [g, entries] of Object.entries(SCHEMA.groups)) {
        const group = {};
        for (const e of entries) group[e.path] = e.default;
        spec[g] = group;
    }
    return spec;
}

/** @param {string} path group.param dot path
 *  @returns {{entry: object, group: string, key: string}} */
function resolvePath(path) {
    if (typeof path !== 'string') throw new Error(`unknown path '${path}'`);
    const i = path.indexOf('.');
    if (i <= 0) throw new Error(`unknown path '${path}'`);
    const group = path.slice(0, i), key = path.slice(i + 1);
    const entries = SCHEMA.groups[group];
    const entry = entries && entries.find(e => e.path === key);
    if (!entry) throw new Error(`unknown path '${path}'`);
    return { entry, group, key };
}

/** @returns {*} the value at the dot path; throws on unknown path */
export function getSpec(spec, path) {
    const { group, key } = resolvePath(path);
    if (!spec || typeof spec !== 'object' || !spec[group] || typeof spec[group] !== 'object')
        throw new Error(`unknown path '${path}'`);
    return spec[group][key];
}

/** @returns {object} a shallow-cloned spec with the value set; input is never mutated */
export function setSpec(spec, path, value) {
    const { group, key } = resolvePath(path);
    if (!spec || typeof spec !== 'object' || !spec[group] || typeof spec[group] !== 'object')
        throw new Error(`unknown path '${path}'`);
    return { ...spec, [group]: { ...spec[group], [key]: value } };
}

/** @returns {object|null} the SCHEMA entry for the dot path, or null */
export function paramInfo(path) {
    try { return resolvePath(path).entry; } catch (e) { return null; }
}

/** @returns {{ok: boolean, errors: {path: string, message: string}[]}} all validation errors */
export function validate(spec) {
    const errors = [];
    if (!spec || typeof spec !== 'object')
        return { ok: false, errors: [{ path: 'spec', message: 'spec must be an object' }] };
    if (spec.specVersion !== SPEC_VERSION)
        errors.push({ path: 'specVersion', message: `specVersion must be ${SPEC_VERSION}` });
    for (const key of Object.keys(spec)) {
        if (key === 'specVersion') continue;
        const entries = SCHEMA.groups[key];
        if (!entries) { errors.push({ path: key, message: `unknown group '${key}'` }); continue; }
        const group = spec[key];
        if (!group || typeof group !== 'object') {
            errors.push({ path: key, message: `group '${key}' must be an object` });
            continue;
        }
        for (const [k, v] of Object.entries(group)) {
            const e = entries.find(en => en.path === k);
            if (!e) { errors.push({ path: `${key}.${k}`, message: `unknown param '${key}.${k}'` }); continue; }
            if (e.type === 'number') {
                if (typeof v !== 'number' || !Number.isFinite(v))
                    errors.push({ path: `${key}.${k}`, message: `expected number, got ${typeof v}` });
                else if (v < e.min || v > e.max)
                    errors.push({ path: `${key}.${k}`, message: `out of range [${e.min}, ${e.max}]` });
            } else if (typeof v !== e.type) {
                errors.push({ path: `${key}.${k}`, message: `expected ${e.type}, got ${typeof v}` });
            }
        }
    }
    return { ok: errors.length === 0, errors };
}

/** @returns {object} draft-07 JSON Schema derived from SCHEMA */
export function toJSONSchema() {
    const properties = {
        specVersion: { type: 'integer', const: SPEC_VERSION, default: SPEC_VERSION },
    };
    for (const [g, entries] of Object.entries(SCHEMA.groups)) {
        const groupProps = {};
        for (const e of entries) {
            const p = { type: e.type, default: e.default, description: e.help };
            if (e.type === 'number') { p.minimum = e.min; p.maximum = e.max; }
            if (e.enum) p.enum = e.enum;
            groupProps[e.path] = p;
        }
        properties[g] = {
            type: 'object',
            additionalProperties: false,
            required: entries.map(e => e.path),
            properties: groupProps,
        };
    }
    return {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        additionalProperties: false,
        required: ['specVersion', ...Object.keys(SCHEMA.groups)],
        properties,
    };
}

/** @param {object} legacy a plain object from an old save
 *  @returns {object} a DeviceSpec; never throws */
export function migrate(legacy) {
    const spec = defaults();
    if (!legacy || typeof legacy !== 'object') return spec;
    const looksLikeSpec = legacy.specVersion === SPEC_VERSION
        && legacy.motor && typeof legacy.motor === 'object'
        && legacy.airframe && typeof legacy.airframe === 'object';
    if (looksLikeSpec) {
        for (const g of GROUP_NAMES) {
            const group = legacy[g];
            if (!group || typeof group !== 'object') continue;
            for (const e of SCHEMA.groups[g])
                if (e.path in group) spec[g][e.path] = group[e.path];
        }
        return spec;
    }
    const isMotorApp = 'ductD' in legacy || 'ductDia' in legacy;
    let group = isMotorApp ? 'motor' : ('span' in legacy ? 'airframe' : null);
    if (!group) {
        let best = null, bestN = 0;
        for (const g of GROUP_NAMES) {
            const n = SCHEMA.groups[g].filter(e => e.path in legacy).length;
            if (n > bestN) { bestN = n; best = g; }
        }
        group = best;
    }
    if (group) {
        for (const e of SCHEMA.groups[group]) {
            if (e.path in legacy) spec[group][e.path] = legacy[e.path];
            else if (e.path === 'ductD' && 'ductDia' in legacy) spec[group].ductD = legacy.ductDia;
        }
    }
    return spec;
}

export const PRESETS = (() => {
    const soarer = setSpec(defaults(), 'airframe.span', 600);
    const s2 = setSpec(soarer, 'airframe.massG', 55);
    const s3 = setSpec(s2, 'motor.ductD', 60);
    return {
        stock: defaults(),
        soarer: setSpec(s3, 'mission.airspeed', 20),
    };
})();
