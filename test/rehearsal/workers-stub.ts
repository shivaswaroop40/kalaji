// Stands in for "cloudflare:workers" when the bot is rehearsed outside Cloudflare.
export class DurableObject<E = unknown> {
  constructor(protected ctx: any, protected env: E) {}
}
