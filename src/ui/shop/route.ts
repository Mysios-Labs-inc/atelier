// Which full-screen page a path names: the counter at `/<token>/counter`, a commission's ticket at `/<token>/c/<leadId>`.

export type Route = { screen: "counter" } | { screen: "ticket"; leadId: string };

/** The screen a path names, and the token's folder the links resolve against. The dev harness, served from a file,
 *  names its route in `window.__ROUTE` instead (dev/fake-app-orca.js); pass it as `named`. */
export function routeOf(path: string, named: unknown = Reflect.get(globalThis, "__ROUTE")): { route: Route; base: string } {
  const harness = typeof named === "string" ? named : null;
  const ticket = /^(.*\/)c\/([^/]+)\/?$/.exec(harness ? `/${harness}` : path);
  if (ticket) {
    // A malformed escape (a hand-edited link) must not blank the page: the raw id then finds no commission, which the
    // ticket says.
    let leadId = ticket[2]!;
    try {
      leadId = decodeURIComponent(leadId);
    } catch {
      // Kept raw.
    }
    return { route: { screen: "ticket", leadId }, base: harness ? "" : ticket[1]! };
  }
  const counter = /^(.*\/)counter\/?$/.exec(path);
  return { route: { screen: "counter" }, base: counter ? counter[1]! : "" };
}
