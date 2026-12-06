import type { CategorySlug } from "../types/marketplace";

/**
 * One paragraph per category, shown above the artist list. Written for people deciding whom to
 * book, so each says what the work is, where it is booked and what to settle before you hire.
 * It makes no claims about how many artists or reviews there are: those come from live data.
 */
export const categoryIntros: Record<CategorySlug, string> = {
  "music-and-bands":
    "Live bands are booked for wedding receptions, sangeet nights, café and hotel evenings, college festivals and corporate dinners. Before you shortlist, decide how long the set should run, whether the band brings its own sound system and lights, and what mix of Hindi, regional and English songs your guests will want. Browse portfolios and sample recordings below, then send a brief to the bands that fit your venue and date.",
  "singers-and-vocalists":
    "Solo singers perform at weddings, ghazal and Sufi evenings, restaurant nights, anniversaries and private concerts. Some sing to backing tracks and others bring a small accompaniment, which changes both the price and the space they need. Check the languages and styles each vocalist lists, listen to their samples, and agree the set length and who supplies the sound before you book.",
  "djs-and-instrumentalists":
    "This category covers DJs as well as players of the saxophone, flute, sitar, tabla, violin and other instruments, who are often hired for cocktail hours, receptions and curated evenings. A DJ usually needs power, a table and a clear time slot, while a soloist may need only a quiet corner and an amplifier. Compare portfolios below and ask each artist what equipment they bring.",
  "dance-and-choreography":
    "Dance artists include classical performers, contemporary and folk troupes, and choreographers who teach families and friends a sangeet routine. Decide whether you want a performance on the night, a rehearsal schedule, or both, because choreographers price by session and troupes price by show. Check group size, stage space and costume needs with the artist early.",
  "photography-and-videography":
    "Event photographers and filmmakers cover weddings, engagements, birthdays, brand launches and portrait sessions. Styles differ a lot, from candid and documentary to formal and editorial, so look at full galleries rather than a few highlights. Agree the number of hours, the edited photos or film you will receive, the delivery date and who owns the files before you confirm.",
  "mehendi-artists":
    "Mehendi artists work on bridal hands and feet, and also on guest henna for mehendi evenings and festivals. Bridal designs can take several hours, so the booking should state the start time, the number of people and whether natural henna is required. Look through each artist's close-up portfolio images and ask how many assistants they bring for large groups.",
  "makeup-and-beauty":
    "Makeup and hair professionals style brides, wedding parties, models and guests for events and shoots. Many travel to the venue or the home, and some bring a team. Ask for a trial session for bridal looks, check which products and skin types the artist works with, and agree the call time with enough buffer before photographs or the ceremony.",
  "saree-draping-and-styling":
    "Saree drapers pleat and pin the saree in regional styles such as Nivi, Bengali, Gujarati and Maharashtrian, and stylists help choose the full look for a wedding, festival or shoot. Draping is usually booked by the person or by the group, so tell the artist how many sarees there are and the fabrics involved. Browse examples below and confirm the time they need per saree.",
  "painters-and-illustrators":
    "Painters and illustrators are hired to sketch guests live at events, to make portraits from photographs and to take on commissioned artwork. Live sketching is priced by the hour and the number of guests, while commissions are priced by size and medium. Check each artist's portfolio for the style you want and agree the timeline and delivery of the finished piece.",
  "wall-art-and-murals":
    "Muralists paint walls for cafés, studios, homes, offices and public-facing businesses. Every project needs the permission of whoever owns or controls the wall, and Cultgig only supports commissioned work of that kind. Share the wall size, surface condition and the look you want in your brief, and ask the artist about paint, timing and how long they expect the work to last.",
  "models-and-fashion-talent":
    "Models and fashion talent are booked for lookbooks, campaigns, runway shows, brand events and catalogue shoots. A good brief states the usage of the images, the shoot length, the look and any travel. Review each portfolio for the style you need and confirm the fee, the usage rights and the schedule in writing before the day.",
  "tattoo-artists":
    "Tattoo artists on Cultgig work from licensed, hygienic studios and only with adults. Look at healed work in each portfolio as well as fresh photos, and discuss the design, size, placement and aftercare in advance. A good artist will explain the process and tell you honestly if a design will not age well on the chosen part of the body.",
  "decorators-and-florists":
    "Decorators and florists design mandaps, stages, entrances, tables and lighting for weddings, receptions and corporate events. Pricing depends on the size of the space, the flowers or materials, and how many hours the team needs for set-up and take-down. Share your venue, guest count and colour ideas, and ask what is included in the fee and who removes the decor.",
  "emcees-and-event-hosts":
    "Emcees and hosts keep wedding functions, award nights, product launches and panel discussions running to time. Many work in several languages, so choose someone who can speak in the languages your guests use. Share the schedule and any family or sponsor names that need to be announced, and ask each host how they prepare for an event.",
  "other-creative-professionals":
    "This category holds the crafts that do not fit elsewhere: calligraphers for invitations and signage, spoken-word poets, sound engineers and other cultural practitioners. Because the work varies so much, a clear brief matters more here than anywhere else. Describe what you want, the date and the venue, and let artists propose how they would do it.",
};
