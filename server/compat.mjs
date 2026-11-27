// Names that changed in 0.3.0, when the code moved to English. The old Spanish
// names keep working: environment variables, command-line flags and the
// subcommands of «office» (also installed as «oficina»).

/** Environment variables: new name ← old name. */
export const ENV_ALIASES = {
  PORT: 'PUERTO',
  DATA_DIR: 'DATOS',
  NO_OPEN: 'NO_ABRIR',
  ENGINE: 'MOTOR',
  SIM_SPEED: 'SIM_VELOCIDAD',
};

/** A copy of `env` where each new name is filled from its old name when only the old one is set. */
export function withEnvAliases(env = process.env) {
  const out = { ...env };
  for (const [now, before] of Object.entries(ENV_ALIASES)) if (out[now] === undefined && out[before] !== undefined) out[now] = out[before];
  return out;
}

/** Command-line flags: old name → new name. */
export const FLAG_ALIASES = {
  '--simulado': '--simulated',
  '--revisar': '--check',
  '--limpiar-tablero': '--clear-board',
  '--ya': '--now',
  '--autor': '--author',
  '--mensaje': '--message',
  '--sobre': '--onto',
  '--sin-git': '--no-git',
  '--sin-pruebas': '--no-tests',
  '--de-nuevo': '--again',
  '--si': '--yes',
  '--motor': '--engine',
  '--modelo': '--model',
  '--proveedor': '--provider',
  '--nombre': '--name',
  '--persona': '--person',
  '--equipo': '--team',
  '--proyecto': '--project',
};

/** The same arguments with the old flag names replaced by the new ones. */
export const normalizeArgs = (args = []) => args.map((a) => FLAG_ALIASES[a] ?? a);

/** Subcommands of «office»: old name → new name. */
export const COMMAND_ALIASES = {
  abrir: 'open',
  configurar: 'setup',
  reiniciar: 'restart',
  detener: 'stop',
  apagar: 'stop',
  estado: 'status',
  registro: 'log',
  enlace: 'link',
  simulado: 'simulated',
  actualizar: 'update',
  instalar: 'install',
  desinstalar: 'uninstall',
};
