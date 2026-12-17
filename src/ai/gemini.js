import { GoogleGenAI } from '@google/genai';

export class GeminiClient {
  #client;
  #model;

  constructor({ apiKey, model }) {
    this.#client = new GoogleGenAI({ apiKey });
    this.#model = model;
  }

  get model() {
    return this.#model;
  }

  async generateJson({ instructions, input, schema, signal }) {
    const response = await this.#client.models.generateContent({
      model: this.#model,
      contents: input,
      config: {
        systemInstruction: instructions,
        responseMimeType: 'application/json',
        responseJsonSchema: schema,
        abortSignal: signal,
      },
    });

    if (!response.text) throw new Error('Gemini returned an empty answer');
    return JSON.parse(response.text);
  }
}
