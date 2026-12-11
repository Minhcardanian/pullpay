import { useEffect, useState } from "react";

export type Route =
  | { page: "home" }
  | { page: "checkout"; payload: string }
  | { page: "portal" }
  | { page: "merchant"; section: "overview" | "plans" | "subscribers" | "settings" };

const SECTIONS = ["overview", "plans", "subscribers", "settings"] as const;

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, "");
  if (path.startsWith("offer=")) return { page: "checkout", payload: path };
  const [head, rest] = [path.split("/")[0], path.split("/").slice(1).join("/")];
  if (head === "checkout" && rest) return { page: "checkout", payload: rest };
  if (head === "portal") return { page: "portal" };
  if (head === "merchant") {
    const section = SECTIONS.find((s) => s === rest) ?? "overview";
    return { page: "merchant", section };
  }
  return { page: "home" };
}

export const href = (path: string) => `#/${path}`;

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
