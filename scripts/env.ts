import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

/** Sets KEY=value in .env (adds or replaces the line). Never prints the value. */
export function setEnv(key: string, value: string, file = ".env"): void {
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const i = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (i >= 0) { lines[i] = `${key}=${value}`; writeFileSync(file, lines.join("\n")); }
  else appendFileSync(file, `${lines.length && lines[lines.length - 1] !== "" ? "\n" : ""}${key}=${value}\n`);
}
