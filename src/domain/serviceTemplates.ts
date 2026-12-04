import type { CategorySlug } from "../types/marketplace";

export interface ServiceTemplate {
  title: string;
  inclusions: string[];
}

const STARTER_PACKAGES: readonly { titleSuffix: string; inclusions: string[] }[] = [
  {
    titleSuffix: "essentials",
    inclusions: ["Pre-event planning", "Event-day service", "Standard setup"],
  },
  {
    titleSuffix: "plus",
    inclusions: ["Planning call", "Extended event coverage", "Pack-down included"],
  },
  {
    titleSuffix: "signature experience",
    inclusions: ["Personalised brief", "Priority preparation", "Dedicated event-day support"],
  },
] as const;

const CATEGORY_LABELS: Record<CategorySlug, string> = {
  "music-and-bands": "Music & bands",
  "singers-and-vocalists": "Singers & vocalists",
  "djs-and-instrumentalists": "DJs & instrumentalists",
  "dance-and-choreography": "Dance & choreography",
  "photography-and-videography": "Photography & videography",
  "mehendi-artists": "Mehendi artists",
  "makeup-and-beauty": "Makeup & beauty",
  "saree-draping-and-styling": "Saree draping & styling",
  "painters-and-illustrators": "Painters & illustrators",
  "wall-art-and-murals": "Wall art & murals",
  "models-and-fashion-talent": "Models & fashion talent",
  "tattoo-artists": "Tattoo artists",
  "decorators-and-florists": "Decorators & florists",
  "emcees-and-event-hosts": "Emcees & event hosts",
  "other-creative-professionals": "Creative services",
};

export function starterServiceTemplates(category: CategorySlug): ServiceTemplate[] {
  const label = CATEGORY_LABELS[category];
  return STARTER_PACKAGES.map((template) => ({
    title: `${label} ${template.titleSuffix}`,
    inclusions: [...template.inclusions],
  }));
}
