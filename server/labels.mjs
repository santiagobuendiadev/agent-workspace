// How the values the code keeps in English are said to people (the interface is in Spanish).

export const STATUS_NAMES = {
  pending: 'pendiente',
  in_progress: 'en curso',
  waiting: 'esperando',
  question: 'con una pregunta',
  done: 'hecha',
  failed: 'fallida',
  cancelled: 'cancelada',
};

export const PRIORITY_NAMES = { urgent: 'urgente', normal: 'normal', low: 'baja' };

/** The Spanish name of a status or priority, or the value itself if it has none. */
export const statusName = (s) => STATUS_NAMES[s] ?? s;
export const priorityName = (p) => PRIORITY_NAMES[p] ?? p;
