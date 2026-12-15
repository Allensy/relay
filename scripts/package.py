"""Build the portable and source archives after npm ci and npm run build."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "release" / "relay-local.zip"
OUT.parent.mkdir(exist_ok=True)

project_files = [
    "package.json", "package-lock.json", "LICENSE", "README.md", "START.txt",
    "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "SECURITY.md",
    "Start Relay.command", "Start Relay.cmd",
]

files = project_files + [
    "docs/setup.md", "docs/events.md", "docs/architecture.md", "public/mark.svg",
    "docs/monitor.png", "docs/task.png", "src/events.ts", "src/identity.ts", "src/integrations.ts",
    "node_modules/yaml/package.json", "node_modules/yaml/LICENSE",
    "docs/lobe-icons-LICENSE",
]
for folder, pattern in [
    ("server", "*.ts"), ("dist", "*"), ("node_modules/yaml/dist", "*.js"),
]:
    files.extend(str(p.relative_to(ROOT)) for p in (ROOT / folder).rglob(pattern) if p.is_file())

if not (ROOT / "dist/index.html").is_file():
    raise SystemExit("Run npm run build before packaging.")

with ZipFile(OUT, "w", ZIP_DEFLATED) as archive:
    for name in sorted(files):
        archive.write(ROOT / name, Path("Relay") / name)
    for package in ["react", "react-dom", "scheduler", "lucide-react",
                    "@fontsource-variable/geist", "@fontsource-variable/geist-mono"]:
        archive.write(ROOT / "node_modules" / package / "LICENSE",
                      "Relay/licenses/" + package.split("/")[-1] + ".txt")

print(OUT)


# Only include project files. A checkout can also contain private event logs,
# settings backups and local environment files.
source = OUT.with_name("relay-source.zip")
entries = project_files + [
    ".prettierrc", ".gitignore", ".gitattributes", "index.html", "tsconfig.json", "playwright.config.ts",
    ".github/CODEOWNERS", ".github/PULL_REQUEST_TEMPLATE.md", ".github/rulesets/main.json",
]
for folder, patterns in {
    ".github/workflows": ["*.yml"],
    ".github/ISSUE_TEMPLATE": ["*.yml"],
    "docs": ["*.md", "*.png", "*-LICENSE"],
    "public": ["*.svg"],
    "scripts": ["*.py"],
    "server": ["*.ts"],
    "src": ["*.ts", "*.tsx", "*.css"],
    "tests": ["*.ts"],
}.items():
    for pattern in patterns:
        entries.extend(str(p.relative_to(ROOT)) for p in (ROOT / folder).rglob(pattern)
                       if p.is_file() and not p.is_symlink())

with ZipFile(source, "w", ZIP_DEFLATED) as archive:
    for name in sorted(entries):
        archive.write(ROOT / name, Path("relay") / name)
print(source)
