const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const staleDirs = [
  path.join(root, ".next", "types"),
  path.join(root, ".next", "dev", "types"),
];

for (const dir of staleDirs) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

execSync("npx next typegen", { cwd: root, stdio: "inherit" });
execSync("npx tsc --noEmit", { cwd: root, stdio: "inherit" });
