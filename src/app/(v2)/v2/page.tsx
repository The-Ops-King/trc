import { redirect } from "next/navigation";
import { hasSession } from "@/lib/guard";
import Client from "./client";

export const dynamic = "force-dynamic";

export default async function V2() {
  if (!(await hasSession())) redirect("/login");
  return <Client />;
}
