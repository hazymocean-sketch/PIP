"use client";
import { useFormStatus } from "react-dom";
import c from "./lockin.module.css";
export function MoveButton() {
  const { pending } = useFormStatus();
  return <button type="submit" className={c.go} disabled={pending}>{pending ? "Backing up and moving…" : "Back up and move into PIP"}</button>;
}
