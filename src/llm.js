// LLM adapter. The session only needs: stream({ system, messages, tools, signal, onText })
// -> { content, stopReason }. Text deltas go to onText as they arrive, so speech starts on the
// first tokens. Tests swap this for a scripted fake.
import Anthropic from '@anthropic-ai/sdk';

export class AnthropicLLM {
  constructor({ apiKey, model, baseURL, maxTokens = 400 } = {}) {
    this.options = { apiKey, ...(baseURL ? { baseURL } : {}) };
    this.model = model;
    this.maxTokens = maxTokens;
    this.client = null;
  }

  // Created on first use, so the server starts (and /health works) before a key is configured.
  getClient() {
    if (!this.client) this.client = new Anthropic(this.options);
    return this.client;
  }

  async stream({ system, messages, tools, signal, onText }) {
    let partial = '';
    const stream = this.getClient().messages.stream(
      { model: this.model, max_tokens: this.maxTokens, system, messages, tools },
      { signal },
    );
    stream.on('text', (delta) => {
      partial += delta;
      onText(delta);
    });
    try {
      const msg = await stream.finalMessage();
      return { content: msg.content, stopReason: msg.stop_reason };
    } catch (err) {
      if (signal?.aborted) {
        // Interrupted by the caller: keep what was already spoken.
        return { content: partial ? [{ type: 'text', text: partial }] : [], stopReason: 'aborted' };
      }
      throw err;
    }
  }
}
