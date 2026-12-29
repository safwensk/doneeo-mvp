import { SAMPLE_EXECUTOR_ALTERNATIVES } from "./executor-pool";

export type SampleTeamReview = {
  author: string;
  rating: number;
  comment: string;
};

export type SampleWorkHistoryEntry = {
  title: string;
  summary: string;
};

export type SampleTeamProfile = {
  headline: string;
  serviceArea: string;
  skills: string[];
  similarJobs: string[];
  workHistory: SampleWorkHistoryEntry[];
  reviews: SampleTeamReview[];
};

// Fictional examples for the preview. These are not customer testimonials or verified work records.
const primaryProfiles: Readonly<Record<string, SampleTeamProfile>> = {
  "Nadia B.": {
    headline: "Residential cleaning",
    serviceArea: "Montréal area",
    skills: ["Kitchen and bathroom cleaning", "Surface-specific products", "Recurring visits"],
    similarJobs: ["Cleaned a kitchen and two bathrooms", "Set up a weekly apartment cleaning routine"],
    workHistory: [
      { title: "Kitchen and bathroom reset", summary: "Used products suited to the counters and fixtures, then left each room ready to use." },
      { title: "First cleaning visit for a recurring plan", summary: "Completed the first visit and agreed on a checklist for future visits." },
    ],
    reviews: [
      { author: "Casey", rating: 5, comment: "Nadia checked which products were safe for the counters and left the kitchen ready to use." },
      { author: "Morgan", rating: 5, comment: "The weekly checklist made it easy to agree on what needed attention." },
    ],
  },
  "Alex M.": {
    headline: "Moving lead and driver",
    serviceArea: "Montréal area",
    skills: ["Retail pickups", "Protected transport", "Delivery handoffs"],
    similarJobs: ["Collected and delivered a boxed dishwasher", "Moved furniture with a scheduled elevator booking"],
    workHistory: [
      { title: "Retail appliance delivery", summary: "Confirmed the pickup reference, secured the boxed appliance and documented its condition at handoff." },
      { title: "Furniture move with an elevator booking", summary: "Coordinated loading and delivery around the reserved elevator window." },
    ],
    reviews: [
      { author: "Riley", rating: 5, comment: "Alex checked the pickup reference and let us know when the appliance was on its way." },
      { author: "Avery", rating: 5, comment: "The delivery fit our elevator window and the furniture arrived protected." },
    ],
  },
  "Samir K.": {
    headline: "Heavy-item and on-site handling",
    serviceArea: "Montréal area",
    skills: ["Two-person carries", "Appliance handling", "Moving boxes between floors"],
    similarJobs: ["Carried packed boxes to basement storage", "Helped place an appliance in a tight delivery area"],
    workHistory: [
      { title: "Box carry to a basement garage", summary: "Checked the stairs and placed the packed boxes in the agreed storage areas." },
      { title: "Two-person appliance carry", summary: "Worked with the moving lead to protect a narrow doorway and place the appliance at the handoff point." },
    ],
    reviews: [
      { author: "Jordan", rating: 5, comment: "Samir checked the route before starting and placed the boxes where we asked." },
      { author: "Taylor", rating: 5, comment: "He coordinated the carry with the lead and protected the doorway." },
    ],
  },
  "Julie R.": {
    headline: "Appliance installer",
    serviceArea: "Montréal",
    skills: ["Dishwasher installation", "Leak testing", "Wall mounting"],
    similarJobs: ["Built-in dishwasher replacement", "Condo appliance installation"],
    workHistory: [
      { title: "Built-in dishwasher replacement", summary: "Checked the fit and existing connections, ran a test cycle and recorded the leak check." },
      { title: "Appliance fit and completion check", summary: "Checked the cabinet clearance and walked through the completed installation with the customer." },
      { title: "Wall shelving installation", summary: "Confirmed the shelf positions, mounted and levelled them, and checked stability before handoff." },
    ],
    reviews: [
      { author: "Jamie", rating: 5, comment: "Julie left the kitchen tidy and explained the final checks." },
      { author: "Cameron", rating: 5, comment: "She confirmed the shelf position with us before mounting it and checked that it was level." },
    ],
  },
  "Omar T.": {
    headline: "Plumbing and fixture work",
    serviceArea: "Montréal area",
    skills: ["Fixture replacement", "Water supply and drain checks", "Leak testing"],
    similarJobs: ["Replaced a kitchen faucet and checked for leaks", "Assessed a dishwasher’s existing water and drain connections"],
    workHistory: [
      { title: "Kitchen faucet replacement", summary: "Replaced the existing fixture and checked the water connections for leaks." },
      { title: "Dishwasher connection assessment", summary: "Inspected the existing supply and drain and recorded what the installer could reuse." },
    ],
    reviews: [
      { author: "Drew", rating: 5, comment: "Omar explained what needed to be replaced and checked for leaks with us afterward." },
      { author: "Robin", rating: 5, comment: "He explained which connection could stay and what the installation needed before the work began." },
    ],
  },
  "Sophie L.": {
    headline: "Electrical fixtures and diagnostics",
    serviceArea: "Montréal area",
    skills: ["Lighting fixture work", "Connection assessment", "Operational testing"],
    similarJobs: ["Replaced a hallway light fixture and tested it", "Assessed an existing appliance power connection"],
    workHistory: [
      { title: "Hallway fixture replacement", summary: "Replaced the light fixture and confirmed that it operated correctly." },
      { title: "Appliance power assessment", summary: "Checked the existing connection and documented what needed to be ready before installation." },
    ],
    reviews: [
      { author: "Quinn", rating: 5, comment: "Sophie explained what she had tested and showed us the working fixture." },
      { author: "Alexis", rating: 5, comment: "The assessment made it clear what work was needed before the appliance could be installed." },
    ],
  },
  "Malik D.": {
    headline: "Painting and wall mounting",
    serviceArea: "Montréal area",
    skills: ["Wall preparation", "Interior painting", "Stud checks and mounting"],
    similarJobs: ["Prepared and repainted a living room", "Mounted a shelf after checking the wall and fittings"],
    workHistory: [
      { title: "Interior wall repaint", summary: "Protected the flooring, prepared the walls and checked the finish before cleanup." },
      { title: "Shelf installation and alignment", summary: "Checked the wall and fittings, confirmed the position and levelled the mounted shelf." },
    ],
    reviews: [
      { author: "Reese", rating: 5, comment: "Malik protected the floor and left the painted edges clean." },
      { author: "Blair", rating: 5, comment: "He confirmed the shelf position and showed us how it looked before wrapping up." },
    ],
  },
  "Claire P.": {
    headline: "Home organization and practical support",
    serviceArea: "Montréal area",
    skills: ["Sorting and labelling", "Storage setup", "Errands and household support"],
    similarJobs: ["Sorted and labelled garage storage", "Organized an apartment pantry and put groceries away"],
    workHistory: [
      { title: "Garage storage organization", summary: "Sorted items by use and labelled bins so frequently used items stayed easy to reach." },
      { title: "Grocery pickup and pantry setup", summary: "Checked the grocery list and organized supplies on the agreed shelves." },
    ],
    reviews: [
      { author: "Devon", rating: 5, comment: "Claire asked what we wanted within reach and labelled the bins so we could find everything." },
      { author: "Kelly", rating: 5, comment: "She kept the original grocery list and put items away where we had agreed." },
    ],
  },
  "André G.": {
    headline: "Lawn and garden care",
    serviceArea: "Montréal area",
    skills: ["Mowing and edging", "Seasonal cleanup", "Garden waste preparation"],
    similarJobs: ["Mowed and edged a residential lawn", "Cleared leaves and prepared garden waste for collection"],
    workHistory: [
      { title: "Residential mowing and edging", summary: "Left the agreed planting areas untouched and cleared grass clippings from the paths." },
      { title: "Seasonal leaf cleanup", summary: "Cleared the leaves and prepared the garden waste for collection." },
    ],
    reviews: [
      { author: "Lee", rating: 5, comment: "André checked which areas to leave untouched and cleaned the paths after mowing." },
      { author: "Jules", rating: 5, comment: "He bagged the leaves and left them at the collection spot we agreed on." },
    ],
  },
  "Maya T.": {
    headline: "Light sorting and storage organization",
    serviceArea: "Montréal area",
    skills: ["Sorting and labelling", "Storage setup", "Light household organization"],
    similarJobs: ["Sorted household supplies for a utility room", "Labelled and reorganized a seasonal storage area"],
    workHistory: [
      { title: "Utility room sorting", summary: "Grouped household supplies by use and set aside items the customer wanted to donate." },
      { title: "Seasonal storage setup", summary: "Labelled light containers and arranged items so they were easy to reach." },
    ],
    reviews: [{ author: "Charlie", rating: 5, comment: "The labels made everything easy to find after the visit." }],
  },
  "Sofia B.": {
    headline: "Residential cleaning and surface care",
    serviceArea: "Montréal area",
    skills: ["Routine cleaning", "Kitchen and bathroom cleaning", "Surface-specific products"],
    similarJobs: ["Cleaned a small apartment between visits", "Prepared a kitchen for a recurring cleaning plan"],
    workHistory: [
      { title: "Small apartment cleaning", summary: "Worked through the agreed room checklist and finished with the floors." },
      { title: "Recurring kitchen care", summary: "Confirmed which surfaces needed special care and agreed on the scope for future visits." },
    ],
    reviews: [{ author: "Jo", rating: 5, comment: "Sofia asked which products we preferred and worked through the checklist." }],
  },
};

const alternateProfiles = Object.fromEntries(Object.entries(primaryProfiles).flatMap(([name, primary]) =>
  (SAMPLE_EXECUTOR_ALTERNATIVES[name] ?? []).map((alternateName, index) => [alternateName, {
    headline: primary.headline,
    serviceArea: primary.serviceArea,
    skills: primary.skills,
    similarJobs: index === 0 ? primary.similarJobs : [...primary.similarJobs].reverse(),
    workHistory: primary.similarJobs.map(title => ({
      title,
      summary: index === 0
        ? "Reviewed the scope and timing with the customer, then documented the completed work."
        : "Confirmed site details ahead of the visit and walked through the completed work at handoff.",
    })),
    reviews: index === 0
      ? [{ author: "Skyler", rating: 5, comment: "The plan was clear, and we knew what to expect before the visit." },
         { author: "Noah", rating: 4, comment: "The work was completed as planned. The arrival update helped us get ready." }]
      : [{ author: "Ari", rating: 5, comment: "The work was straightforward to arrange, and the final walkthrough answered our questions." },
         { author: "Parker", rating: 5, comment: "Kept us up to date and checked that everything was finished before leaving." }],
  } satisfies SampleTeamProfile] as const),
));

export const SAMPLE_TEAM_PROFILES: Readonly<Record<string, SampleTeamProfile>> = {
  ...primaryProfiles,
  ...alternateProfiles,
};
