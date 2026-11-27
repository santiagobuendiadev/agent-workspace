// The minimum to run the office, checked before anything else: so an old Node or an
// unsupported system is said in one sentence, instead of ending in a strange error.
export const MIN_NODE = '20.3.0';

const number = (v) => String(v).replace(/^v/, '').split('.').map((x) => Number.parseInt(x, 10) || 0);
export function versionAtLeast(version, minimum = MIN_NODE) {
  const [a, b, c] = number(version);
  const [x, y, z] = number(minimum);
  return a !== x ? a > x : b !== y ? b > y : c >= z;
}

/** [{ severe, text }]: severe stops the start; the rest is a notice. */
export function checkRequirements({ version = process.versions.node, platform = process.platform } = {}) {
  const r = [];
  if (!versionAtLeast(version)) r.push({ severe: true, text: `Necesitas Node ${MIN_NODE.replace(/\.0$/, '')} o más reciente; tienes ${version}. Descárgalo de https://nodejs.org (la versión LTS) y vuelve a intentarlo.` });
  if (platform === 'win32') r.push({ severe: false, text: 'Agent Workspace funciona en Mac y Linux. En Windows, úsalo dentro de WSL (https://learn.microsoft.com/windows/wsl/install): el comando «oficina» y los instaladores de las IA no funcionan en Windows directamente.' });
  return r;
}

/** For the commands: says what is missing and exits if it is severe. */
export function enforceRequirements(options) {
  const r = checkRequirements(options);
  for (const x of r) console.error(`\n  ${x.severe ? '✗' : '!'} ${x.text}`);
  if (r.some((x) => x.severe)) {
    console.error('');
    process.exit(1);
  }
  if (r.length) console.error('');
}
