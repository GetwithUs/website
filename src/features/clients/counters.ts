import { CLIENTS_STATS_MIN } from "@/content/clients";
import type { ClientStats } from "@/features/clients/service";

export type ClientCounter = { label: string; value: number };

/**
 * The home page counters worth showing, each exact: none below CLIENTS_STATS_MIN clients,
 * "Projects delivered" only for finished projects, and the first project's year rather than a
 * count of years (which rounds up).
 */
export function clientCounters(stats: ClientStats): ClientCounter[] {
  if (stats.clientCount < CLIENTS_STATS_MIN) return [];
  return [
    { label: "Clients", value: stats.clientCount },
    ...(stats.deliveredCount > 0
      ? [{ label: "Projects delivered", value: stats.deliveredCount }]
      : []),
    ...(stats.firstYear ? [{ label: "Building since", value: stats.firstYear }] : []),
  ];
}
