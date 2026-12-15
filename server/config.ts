import { integrations } from './registry.ts'
const provider = process.argv[2]
if (!integrations.has(provider)) {
  console.error(
    'Usage: npm run --silent hooks -- ' + integrations.ids.join('|') + ' [--capture-text]',
  )
  process.exit(1)
}
console.log(
  integrations.snippet(
    provider,
    process.argv.includes('--capture-text'),
    Number(process.env.RELAY_PORT || 3000),
  ),
)
