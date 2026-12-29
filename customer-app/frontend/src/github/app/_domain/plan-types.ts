// Extracted from app/page.tsx — behavior unchanged.
import type { QuoteTiming } from "./quote-feasibility";

export type PlanKey = "budget" | "recommended" | "complete";
export type Answers = Record<string, string | boolean>;
export type GoogleRoute = { distanceKm: number; trafficMinutes: number; source: string; legs: Array<{ from: string; to: string; distanceKm: number; trafficMinutes: number }> };
export type ServiceAssignment = { title: string; executors: string; tasks: string; handoff: string; arrival: string; departure: string; handoffAfterTask?: number };

export type PlanOption = {
  key: PlanKey;
  name: string;
  badge: string;
  price: number;
  team: string;
  equipment: string;
  inclusions: string[];
  why: string;
  duration: string;
  repositionMinutes?: number;
  match: string;
  breakdown: string[];
  provider: string;
  providerRating: string;
  comparison?: { availability: string; experience: string; reviews: string };
  rentalTotal: number;
  equipmentRows: Array<{ id: string; name: string; source: "Customer" | "Provider" | "Rental" | "Purchase"; cost: number; availability: string; customerSupplied: boolean }>;
  teamFormation: Array<{ name: string; role: string; rating: string; assets?: string[] }>;
  formationType: "Existing team" | "Doneeo assembled team" | "Solo executor";
  strategy: string;
  credential: string;
  customerParticipation?: string;
  rentalLogistics: string;
  rentalMinutes: number;
  timing?: QuoteTiming;
  fulfillmentLabel: string;
  serviceAssignments: ServiceAssignment[];
};
