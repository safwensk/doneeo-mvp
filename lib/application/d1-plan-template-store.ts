import { isPlanTemplate, isPlanTemplateSignature, planTemplateKey, type PlanTemplate } from "../plan-template";
import type { D1DatabaseLike } from "./d1-requirement-contract-store";

type TemplateObservation = {
  sourceKey: string;
  signature: string;
  template: PlanTemplate;
  now: string;
};

export class D1PlanTemplateStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async record({ sourceKey, signature, template, now }: TemplateObservation): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(sourceKey) || !isPlanTemplateSignature(signature)
      || !isPlanTemplate(template) || planTemplateKey(template) !== signature) {
      throw new Error("Invalid confirmed plan template observation");
    }

    await this.db.batch([this.db.prepare(
      `INSERT INTO confirmed_plan_templates (source_key, signature, definition_json, confirmed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(source_key) DO NOTHING`,
    ).bind(sourceKey, signature, JSON.stringify(template), now)]);
  }

  async find(signature: string): Promise<PlanTemplate | null> {
    if (!isPlanTemplateSignature(signature)) return null;

    const { results } = await this.db.prepare(
      `SELECT definition_json FROM confirmed_plan_templates WHERE signature = ?
       ORDER BY confirmed_at DESC, source_key DESC LIMIT 8`,
    ).bind(signature).all<{ definition_json: string }>();

    for (const row of results) {
      let definition: unknown;
      try {
        definition = JSON.parse(row.definition_json);
      } catch {
        continue;
      }
      if (isPlanTemplate(definition) && planTemplateKey(definition) === signature) return definition;
    }
    return null;
  }
}
