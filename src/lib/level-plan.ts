/** LEVEL.MODE content, January to April 2027 (approved 27 Dec 2026). Every video is free on YouTube. Ids are the save keys: never reuse one for something else. */
/** [YouTube id, title, channel, minutes] */
export type Video = [string, string, string, number];
export type Session = { title: string; vids: Video[]; todo?: string };
/** One weekend. sat is null in Ramadan, when 6–9 PM falls on iftar. */
export type Week = { sat: Session | null; sun: Session; result: string };

/** Saturday of week 1; each week is seven days later. */
export const FIRST_SATURDAY = "2027-01-02";

export const WEEKS: Week[] = [
  { sat: { title: "Opening a sale", vids: [
      ["WqGET55BCi8", "From cold call to close", "30 Minutes to President’s Club", 40],
      ["HLVzEHGLF7Y", "The art of questions", "Exactly What to Say", 13]
    ], todo: "Film a 2-minute pitch as your starting point" },
    sun: { title: "First meetings", vids: [
      ["y0H6G7toc9s", "Discovery masterclass", "30 Minutes to President’s Club", 51],
      ["IRG-YubP1rw", "Small talk", "Harvard Business Review", 10]
    ] },
    result: "10 opening questions for a first meeting" },
  { sat: { title: "Body language", vids: [
      ["4jwUXV4QaTw", "Reading body language", "WIRED", 15],
      ["GWQRFMlvAVc", "First impressions", "Vanessa Van Edwards", 8],
      ["eOoCe3An4VE", "7 cues", "Vanessa Van Edwards", 9],
      ["NLvpzSfVSGA", "Pet peeves", "WIRED", 10]
    ] },
    sun: { title: "Presence", vids: [
      ["d_YZWaSeHws", "7 cues that make you likable", "Big Think", 57],
      ["5c5P8YQeymI", "Introducing yourself", "Vanessa Van Edwards", 5]
    ] },
    result: "Your 60-second introduction: MOOG to Vanta to Calibro" },
  { sat: { title: "Voice", vids: [
      ["eIho2S0ZahI", "Speak so people listen", "TED", 10],
      ["SuaxadRqJpM", "Julian Treasure’s advice", "TED", 34],
      ["HT9_VxN8iSE", "Daily voice routine", "Vinh Giang", 10]
    ] },
    sun: { title: "Speaking clearly", vids: [
      ["BEuwA7Cbbuc", "3 vocal exercises", "Vinh Giang", 7],
      ["so9l8homNCE", "5 voice exercises", "Vinh Giang", 5],
      ["x6TsR3y5Qfg", "Think Faster, Talk Smarter", "Stanford Alumni", 44]
    ] },
    result: "A recording of the introduction with fewer filler words" },
  { sat: { title: "Being remembered", vids: [
      ["Fsr4yrSAIAQ", "Memorable communication", "Stanford GSB", 53]
    ] },
    sun: { title: "Tone and networking", vids: [
      ["2yPjnNeFCnQ", "Mastering tonality", "Jeremy Miner", 26],
      ["Cj98mr_wUA0", "An introvert’s guide to networking", "TEDx", 12]
    ] },
    result: "Second pitch video, compared with week 1" },
  { sat: { title: "Finding clients", vids: [
      ["O2DRPrzTLgI", "B2B prospecting", "Alex Berman", 12],
      ["gtKZ7fP1HZM", "Cold calling masterclass", "30 Minutes to President’s Club", 52]
    ] },
    sun: { title: "Practice only", vids: [], todo: "Map your sectors and areas. Review January" },
    result: "A list of 20 target companies in PIP" },
  { sat: { title: "Qualifying", vids: [
      ["bhYG5nxazVA", "SPIN Selling", "Salesman.com", 11],
      ["l4yTE-5R5Zo", "MEDDIC", "MEDDICC", 11]
    ] },
    sun: { title: "Moving deals", vids: [
      ["nSdluLPOoUY", "The Challenger Sale", "Readitfor.me", 12],
      ["V0m4qzqKJ6E", "Moving a stuck deal", "30 Minutes to President’s Club", 44]
    ] },
    result: "A one-page qualifying checklist" },
  { sat: null,
    sun: { title: "Contracts", vids: [
      ["80_Ta2G3sQ8", "Delivery methods", "Plan and Spec", 10],
      ["r-fkbn0YPs0", "Contract types compared", "Metroun", 5],
      ["gAUrV7nUt0c", "FIDIC explained", "Metroun", 4],
      ["wMG1swC5tXA", "Using FIDIC, Middle East webinar", "Informa Middle East", 59]
    ] },
    result: "Who signs and who pays, for one live project" },
  { sat: null,
    sun: { title: "Changes", vids: [
      ["Du59wDRxy94", "What a change order is", "Jason Schroeder", 8],
      ["fUaWaTR5bXc", "Handling change orders", "Jason Schroeder", 5],
      ["OC1Ka5Yt3po", "Change order fundamentals", "AIA Contract Documents", 61]
    ] },
    result: "Your payment terms and change-order rules" },
  { sat: null,
    sun: { title: "Approvals", vids: [
      ["YpkOcwYFqMc", "Submittals crash course", "H’s Construction Crash Courses", 11],
      ["qNeEfIWlJ7M", "Submittals and deliveries", "Plan and Spec", 12],
      ["MZYIGyoOCaw", "Shop drawings", "What the RFI?", 36]
    ] },
    result: "A list of questions for any main contractor" },
  { sat: null,
    sun: { title: "FF&E", vids: [
      ["5nJdR35_EdM", "How FF&E works", "Everything Architecture", 6],
      ["HY9FP2r2Sng", "Procurement steps", "KLSY Interior Design", 7],
      ["4d1xlEuenpc", "FF&E schedule", "Rayon Academy", 15],
      ["he7gdXKUkDI", "Discovery to delivery", "Source Team", 31]
    ] },
    result: "An FF&E steps list: approval, order, shipping, install, snagging" },
  { sat: { title: "Project basics", vids: [
      ["ZKOL-rZ79gs", "Project management simplified", "Deniz Sasal", 48]
    ] },
    sun: { title: "Breaking down a job", vids: [
      ["PyR2VLP3xnA", "Work breakdown masterclass", "Online PM Courses", 14],
      ["6B63mGj52aw", "Procurement log", "LeanTakt", 9],
      ["J0B0VNuJU8c", "Material procurement", "Plan and Spec", 20]
    ] },
    result: "A work breakdown for one Calibro job" },
  { sat: { title: "Scheduling", vids: [
      ["rxGcV0tuxRU", "Critical path in 5 minutes", "Online PM Courses", 5],
      ["ijZ8AISuYZo", "Critical path guide", "PM Aspirant", 25],
      ["tuQpGzL_14g", "Gantt chart in Excel", "David McLachlan", 16]
    ] },
    sun: { title: "Handover", vids: [
      ["g-qeROmFTME", "What a punch list is", "Jason Schroeder", 8],
      ["ebghSgXKSS4", "Punch list process", "Young Architect", 12]
    ] },
    result: "A project template for MOOG and Calibro" },
  { sat: { title: "Preparing to negotiate", vids: [
      ["MXFpOWDAhvM", "Getting what you want", "Stanford GSB", 25],
      ["RfTalFEeKKE", "Harvard principles", "Erich Pommer Institut", 9],
      ["kJWF2oYzTq0", "BATNA and ZOPA", "Laura McHarrie", 6]
    ] },
    sun: { title: "Tactics", vids: [
      ["MjhDkNmtjy0", "Never split the difference", "TEDx", 12],
      ["tYv44wQYePg", "How to win a negotiation", "Big Think", 7],
      ["XuMsG-PoIPE", "Labels and mirrors", "The Black Swan Group", 4]
    ] },
    result: "A prep sheet: target, limit, what you can trade" },
  { sat: { title: "Price", vids: [
      ["RFk8ZmIDrFM", "“Your price is too high” role play", "The Futur", 13],
      ["EUEn3zdZ0u4", "Price objection, Chris Voss", "Travis Chappell Clips", 13],
      ["Lr9kMxm6CYY", "8 objection answers", "The Futur", 9],
      ["xsv_C5uHrXU", "“You’re too expensive”", "Contractor Fight TV", 8]
    ] },
    sun: { title: "Closing", vids: [
      ["CojS0DwflXc", "3 steps to close", "Alex Hormozi", 14],
      ["Z73dg3FINmY", "Closing playbook", "30 Minutes to President’s Club", 19]
    ] },
    result: "5 answers to “your price is too high”" },
  { sat: { title: "Listening under pressure", vids: [
      ["_3YjumgSteU", "From questions to labels", "The Black Swan Group", 55]
    ] },
    sun: { title: "Practice only", vids: [], todo: "Negotiate with a friend or partner, then swap sides" },
    result: "One full practice negotiation" },
  { sat: { title: "Full pitch", vids: [
      ["l0hVIH3EnlQ", "Pitching an idea", "TED", 5],
      ["PuFj9WUFwrw", "Selling with stories", "Tom Jackobs", 7]
    ], todo: "Rehearse from opening to asking for the order" },
    sun: { title: "Networking", vids: [
      ["vk6sBgGprzc", "Following up after an event", "Samantha Hartley", 14],
      ["ws1J4I5RIIE", "LinkedIn masterclass", "30 Minutes to President’s Club", 27]
    ] },
    result: "A follow-up message for each type of contact" },
  { sat: { title: "Catch up", vids: [], todo: "Catch up on anything missed" },
    sun: { title: "Review", vids: [], todo: "Third pitch video. Review the third and prepare May" },
    result: "Your scorecard for the first third" },
];

/** name, dates, goal, first week, last week */
export const PARTS: [string, string, string, number, number][] = [
  ["Open", "2–31 Jan", "Introduce yourself in 60 seconds and ask good first questions", 1, 5],
  ["Qualify", "6–7 Feb", "Say why a deal is worth chasing, or drop it", 6, 6],
  ["Deliver", "14 Feb – 21\u00a0Mar", "Plan a job from order to handover", 7, 12],
  ["Close", "27 Mar – 25\u00a0Apr", "Hold your price and ask for the order", 13, 17],
];

/** Weekday habits by month: body language, tone, networking. */
export const HABITS: Record<string, [string, string, string]> = {
  January: ["Stand or sit open, hands visible, in every meeting", "Pause for two seconds instead of saying “um”", "Start one new conversation during Saturday site prospecting"],
  February: ["Hold eye contact while the other person finishes", "Slow down when you say a price or a date", "Send one follow-up within 24 hours of each new contact"],
  March: ["Notice when a client leans in or pulls back", "End sentences downwards, not like a question", "Reconnect with two old contacts a week"],
  April: ["Stay still and quiet after you give your price", "Record one call a week, with permission, and listen back", "Go to one industry event with three people in mind to meet"],
};

/** goal, then [name, YouTube handle] */
export const CHANNELS: [string, ...[string, string][]][] = [
  ["Meetings and closing", ["30 Minutes to President’s Club", "30MPC"]], ["Negotiation", ["Chris Voss", "NegotiationMastery"]], ["Price objections", ["The Futur", "thefutur"]],
  ["Body language", ["Vanessa Van Edwards", "Vvanedwards"]], ["Voice", ["Vinh Giang", "askvinh"]], ["Speaking", ["Stanford GSB", "stanfordgsb"]],
  ["Contractors and sites", ["Plan and Spec", "planandspec"], ["Metroun", "Metroun"]], ["Project planning", ["Online PM Courses", "Onlinepmcourses"], ["David McLachlan", "davidmclachlanproject"]],
];
