import { notFound } from "next/navigation";

// Any address that isn't a page. With two root layouts (this one and /v2's) Next has no single layout for its 404 page, so this keeps
// the one the dashboard has always shown.
export default function Missing() {
  notFound();
}
