"use client";

import { useEffect, useState } from "react";
import type { MailTheme } from "@/lib/mail-theme";
import { MailClient } from "../mail-client";
import { installDemoApi, uninstallDemoApi } from "./demo-api";

/**
 * The real MailFlow app, signed in to a sample mailbox. The app's own components render
 * unchanged; only its requests to /api are answered in the browser with sample data.
 */
export function DemoClient({ initialTheme }: { initialTheme: MailTheme }) {
  // Rendered only after the demo server is in place, so no request reaches the real API.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    installDemoApi();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- The app may only render once fetch is replaced.
    setReady(true);
    return uninstallDemoApi;
  }, []);
  if (!ready) return <div className="min-h-screen bg-background" />;
  return <MailClient initialConnected initialTheme={initialTheme} />;
}
