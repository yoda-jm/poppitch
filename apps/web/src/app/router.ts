import { useEffect, useState } from "react";

export type Route =
  | { name: "songs" }
  | { name: "practice"; songId: string; partId: string }
  | { name: "takes" }
  | { name: "take"; takeId: string }
  | { name: "compare"; a: string; b: string }
  | { name: "settings" }
  | { name: "calibration" }
  | { name: "diagnostics" }
  | { name: "welcome" }
  | { name: "admin" };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  switch (parts[0]) {
    case "practice":
      if (parts[1] && parts[2]) return { name: "practice", songId: parts[1], partId: parts[2] };
      return { name: "songs" };
    case "takes":
      return parts[1] ? { name: "take", takeId: parts[1] } : { name: "takes" };
    case "compare":
      return parts[1] && parts[2]
        ? { name: "compare", a: parts[1], b: parts[2] }
        : { name: "takes" };
    case "settings":
      return { name: "settings" };
    case "calibration":
      return { name: "calibration" };
    case "diagnostics":
      return { name: "diagnostics" };
    case "welcome":
      return { name: "welcome" };
    case "admin":
      return { name: "admin" };
    default:
      return { name: "songs" };
  }
}

export function href(r: Route): string {
  switch (r.name) {
    case "practice":
      return `#/practice/${encodeURIComponent(r.songId)}/${encodeURIComponent(r.partId)}`;
    case "take":
      return `#/takes/${encodeURIComponent(r.takeId)}`;
    case "compare":
      return `#/compare/${encodeURIComponent(r.a)}/${encodeURIComponent(r.b)}`;
    default:
      return `#/${r.name === "songs" ? "" : r.name}`;
  }
}

export function navigate(r: Route): void {
  location.hash = href(r);
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
