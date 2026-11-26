// Lo mínimo para correr la oficina, revisado antes de todo: así un Node viejo o un
// sistema sin soporte se dicen en una frase, en vez de terminar en un error raro.
export const NODE_MINIMO = '20.3.0';

const numero = (v) => String(v).replace(/^v/, '').split('.').map((x) => Number.parseInt(x, 10) || 0);
export function versionAlMenos(version, minimo = NODE_MINIMO) {
  const [a, b, c] = numero(version);
  const [x, y, z] = numero(minimo);
  return a !== x ? a > x : b !== y ? b > y : c >= z;
}

/** [{ grave, texto }]: grave detiene el arranque; lo demás es un aviso. */
export function revisarRequisitos({ version = process.versions.node, plataforma = process.platform } = {}) {
  const r = [];
  if (!versionAlMenos(version)) r.push({ grave: true, texto: `Necesitas Node ${NODE_MINIMO.replace(/\.0$/, '')} o más reciente; tienes ${version}. Descárgalo de https://nodejs.org (la versión LTS) y vuelve a intentarlo.` });
  if (plataforma === 'win32') r.push({ grave: false, texto: 'Agent Workspace funciona en Mac y Linux. En Windows, úsalo dentro de WSL (https://learn.microsoft.com/windows/wsl/install): el comando «oficina» y los instaladores de las IA no funcionan en Windows directamente.' });
  return r;
}

/** Para los comandos: dice lo que falte y sale si es grave. */
export function exigirRequisitos(opciones) {
  const r = revisarRequisitos(opciones);
  for (const x of r) console.error(`\n  ${x.grave ? '✗' : '!'} ${x.texto}`);
  if (r.some((x) => x.grave)) {
    console.error('');
    process.exit(1);
  }
  if (r.length) console.error('');
}
