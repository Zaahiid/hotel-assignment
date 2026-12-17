// Fallback for when Gemini is unavailable.

const TOPIC_KEYWORDS = {
  safety: [
    'fire', 'smoke', 'burning', 'gas', 'spark', 'electric shock', 'exposed wire', 'injur', 'hurt', 'bleeding',
    'fell', 'slipped', 'broken glass', 'flood', 'unconscious', 'ambulance', 'emergency',
    'carbon monoxide', 'threaten', 'unsafe', 'dangerous',
  ],
  refund: ['refund', 'money back', 'reimburse', 'compensat', 'discount', 'chargeback', 'pay back'],
  noise: ['noise', 'noisy', 'loud', 'music', 'party', 'shouting', 'banging'],
  late_arrival: ['arrive late', 'arriving late', 'late arrival', 'running late', 'be late', 'delayed'],
  early_checkin: [
    'early check', 'check in early', 'check-in early', 'arrive early', 'arriving early', 'before check-in',
    'before check in',
  ],
  lost_property: ['left my', 'lost my', 'forgot my', 'left behind', 'lost property', 'cannot find my'],
  room_problem: [
    'broken', 'not working', 'stopped working', "doesn't work", 'does not work', "won't", 'leak', 'dirty',
    'no hot water', 'heating', 'heater', 'air con', 'shower', 'toilet', 'stain', 'smell', 'wifi', 'no funciona',
  ],
};

const REPAIR_WORDS = [
  'broken', 'not working', 'stopped working', "doesn't work", 'does not work', "won't", 'leak',
  'no hot water', 'spark', 'exposed wire', 'flood', 'burning', 'no funciona',
];

const STEP_FREE_WORDS = [
  'wheelchair', 'stairs', 'step-free', 'step free', 'mobility', 'crutches', 'walking frame', 'walker',
  'ground floor', 'cannot climb', "can't climb", 'disabled', 'disability',
];

export function triageByKeywords(text) {
  const lower = text.toLowerCase();
  const topics = Object.keys(TOPIC_KEYWORDS).filter((topic) =>
    TOPIC_KEYWORDS[topic].some((word) => lower.includes(word)),
  );

  return {
    topics,
    someoneCouldGetHurt: topics.includes('safety'),
    wantsMoneyBack: topics.includes('refund'),
    needsRepair: REPAIR_WORDS.some((word) => lower.includes(word)),
    reply: '',
  };
}

export function mentionsMoneyBack(text) {
  return /refund|money back|reimburs|compensat|chargeback/i.test(text);
}

export function readCommentByKeywords(comment) {
  const lower = comment.toLowerCase();
  const needs = { minRoomType: null, stepFree: false, floors: [], reason: 'keyword rules', byKeywords: true };

  if (STEP_FREE_WORDS.some((word) => lower.includes(word))) needs.stepFree = true;
  if (/family room|three beds|3 beds|\bcot\b|extra bed/.test(lower)) needs.minRoomType = 'family';
  else if (/double bed|twin|two beds|2 beds|bigger bed|joining me/.test(lower)) needs.minRoomType = 'double';

  if (/(high|top|upper) floor|(floor 3|third floor|3rd floor) or (higher|above)/.test(lower)) needs.floors = [3, 4];
  else if (/heights|(low|lower) floor|nothing above the (second|2nd) floor/.test(lower)) needs.floors = [1, 2];

  return needs;
}

export function readNoticeByKeywords(text) {
  const lower = text.toLowerCase();
  const rooms = [...new Set([...text.matchAll(/\b([1-4]0[1-5])\b/g)].map((match) => Number(match[1])))];
  const floors = [...new Set([...lower.matchAll(/\bfloor\s+([1-4])\b/g)].map((match) => Number(match[1])))];
  const mustEmpty = /empty|move|evacuat|closed|close |out of service|not be used|do not use|unavailable/.test(lower);
  const mustClean = /clean|ready/.test(lower);

  return {
    summary: 'Read by keyword rules, check it',
    deadline: '',
    blockRooms: mustEmpty ? rooms : [],
    blockFloors: mustEmpty ? floors : [],
    unblockRooms: [],
    unblockFloors: [],
    cleanRooms: mustClean ? rooms : [],
    repairRooms: [],
    unblockAt: '',
    cleaners: null,
    manualSteps: ['Gemini could not read this notice. Check the plan above and correct it with npm run ctl.'],
  };
}
