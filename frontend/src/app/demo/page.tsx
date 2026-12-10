import { cookies } from "next/headers";
import { MAIL_THEME_COOKIE } from "@/lib/mail-theme";
import { DemoClient } from "./demo-client";

export default async function DemoPage() {
  const theme = (await cookies()).get(MAIL_THEME_COOKIE)?.value === "dark" ? "dark" : "light";
  return <DemoClient initialTheme={theme} />;
}
