import { redirect } from "next/navigation";

export default function IncidentsPage() {
  redirect("/follow-ups?section=incidents");
}
