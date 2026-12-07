// Regenerates packages/*-bindings from the contract WASMs.
// Usage: pnpm contracts:bindings   (then: pnpm --filter @builder-stellar/<name>-bindings build)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { run } from './lib.mjs';

const buildDir = 'target/wasm32v1-none/release';
const contracts = [
  {
    packageName: 'token',
    wasmPath: `${buildDir}/token.wasm`,
    outputDir: 'packages/token-bindings',
    packageJsonName: '@builder-stellar/token-bindings'
  },
  {
    packageName: 'governor',
    wasmPath: `${buildDir}/governor.wasm`,
    outputDir: 'packages/governor-bindings',
    packageJsonName: '@builder-stellar/governor-bindings'
  },
  {
    packageName: 'treasury',
    wasmPath: `${buildDir}/treasury.wasm`,
    outputDir: 'packages/treasury-bindings',
    packageJsonName: '@builder-stellar/treasury-bindings'
  },
  {
    packageName: 'auction',
    wasmPath: `${buildDir}/auction.wasm`,
    outputDir: 'packages/auction-bindings',
    packageJsonName: '@builder-stellar/auction-bindings'
  },
  {
    packageName: 'manager',
    wasmPath: `${buildDir}/manager.wasm`,
    outputDir: 'packages/manager-bindings',
    packageJsonName: '@builder-stellar/manager-bindings'
  },
  {
    packageName: 'metadata',
    wasmPath: `${buildDir}/metadata.wasm`,
    outputDir: 'packages/metadata-bindings',
    packageJsonName: '@builder-stellar/metadata-bindings'
  },
  {
    packageName: 'marketplace',
    wasmPath: `${buildDir}/marketplace.wasm`,
    outputDir: 'packages/marketplace-bindings',
    packageJsonName: '@builder-stellar/marketplace-bindings'
  },
  {
    // The per-DAO ClaimMinter module (crate `minter`, registry kind `claims`).
    packageName: 'claim_minter',
    wasmPath: `${buildDir}/minter.wasm`,
    outputDir: 'packages/claim-minter-bindings',
    packageJsonName: '@builder-stellar/claim-minter-bindings'
  }
];

function rewritePackageJsonName(outputDir, packageJsonName) {
  const packageJsonPath = `${outputDir}/package.json`;
  const generated = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  // The generator writes no license; add the repository's, after `version`.
  const packageJson = {};
  for (const [key, value] of Object.entries(generated)) {
    if (key === 'license') continue;
    packageJson[key] = value;
    if (key === 'version') packageJson.license = 'MIT';
  }
  packageJson.license ??= 'MIT';
  packageJson.name = packageJsonName;
  packageJson.dependencies['@stellar/stellar-sdk'] = '^17.5.0';
  // The repository's TypeScript, not the generator's.
  if (packageJson.devDependencies) packageJson.devDependencies.typescript = '^6.0.3';
  writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
}

// TypeScript 6 needs rootDir set when it emits; the generated tsconfig doesn't set it.
function patchTsconfig(outputDir) {
  const tsconfigPath = `${outputDir}/tsconfig.json`;
  const tsconfig = JSON.parse(readFileSync(tsconfigPath, 'utf8'));
  tsconfig.compilerOptions.rootDir = './src';
  writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2));
}

function patchGeneratedBindings(packageName, outputDir) {
  const typesPath = `${outputDir}/src/types.ts`;

  // The SDK generator emits error enums as value-only objects, while clients
  // use them as the error type in Result return values.
  if (packageName === 'manager') {
    const typesContent = readFileSync(typesPath, 'utf8');
    // Insert the type right after the `ManagerError` object. Anchoring on the
    // next declaration broke whenever that declaration's doc comment changed.
    const start = typesContent.indexOf('export const ManagerError = {');
    const end = start === -1 ? -1 : typesContent.indexOf('\n}\n', start);
    if (end === -1) {
      throw new Error(`${typesPath}: ManagerError object not found; the type patch needs updating`);
    }
    const at = end + '\n}\n'.length;
    writeFileSync(
      typesPath,
      `${typesContent.slice(0, at)}\nexport type ManagerError = typeof ManagerError[keyof typeof ManagerError];\n${typesContent.slice(at)}`
    );
  }
}

// Build with the same toolchain path that produces the deployable WASM
// (`stellar contract build`, spec shaking v2 on). The legacy
// SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2=0 build embeds every
// unused library type (e.g. OpenZeppelin RWA/Governor enums) in the spec, which
// makes the generator emit duplicate/colliding types and bindings that do not
// match the deployed contract spec.
run('stellar', ['contract', 'build', '--locked']);

for (const contract of contracts) {
  mkdirSync(contract.outputDir, { recursive: true });
  // `generate --overwrite` replaces README.md with generic boilerplate; keep ours.
  const readmePath = `${contract.outputDir}/README.md`;
  const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : null;
  run('pnpm', [
    'dlx',
    '@stellar/stellar-sdk@17.0.1',
    'generate',
    '--wasm',
    contract.wasmPath,
    '--output-dir',
    contract.outputDir,
    '--contract-name',
    contract.packageName,
    '--overwrite'
  ]);
  if (readme !== null) writeFileSync(readmePath, readme);
  patchGeneratedBindings(contract.packageName, contract.outputDir);
  rewritePackageJsonName(contract.outputDir, contract.packageJsonName);
  patchTsconfig(contract.outputDir);
}

// `generate --overwrite` deletes each package's node_modules (the pnpm symlinks
// to @stellar/stellar-sdk, buffer and typescript). Without relinking, `tsc`
// fails with "Cannot find module '@stellar/stellar-sdk'" and the cascading
// "Property 'spec'/'txFromJson' does not exist on type 'Client'" errors.
run('pnpm', ['install']);
