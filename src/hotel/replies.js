import { REPLY_TOPICS } from './rules.js';

// Only a manager can agree to give money back.
const MONEY_PROMISES = [
  /\b(will|'ll|going to)\s+(be\s+)?(refund|reimburs|compensat|waive)/i,
  /\b(refund|reimbursement|compensation|discount|money)\b[^.!?]*\b(has been|have been|will be|is being)\s+(issued|processed|approved|arranged|sent|given|returned|applied)/i,
  /\byou(\s+will|'ll)\s+(get|receive)\b[^.!?]*\b(refund|money back|compensation|discount)/i,
];

export function isUrgent(triage) {
  return triage.someoneCouldGetHurt || triage.topics.includes('safety');
}

// escalate is set by rule here, never by the model.
export function buildReply(triage) {
  const topics = new Set(triage.topics.filter((topic) => REPLY_TOPICS.includes(topic)));
  if (triage.wantsMoneyBack) topics.add('refund');
  if (triage.someoneCouldGetHurt) topics.add('safety');
  if (topics.size === 0) topics.add('question');

  const escalate = topics.has('refund') || topics.has('safety');
  const draft = triage.reply?.trim();
  const text = draft && !promisesMoney(draft) ? draft : standardReply(topics);

  return { topics: [...topics], escalate, text };
}

export function promisesMoney(text) {
  return MONEY_PROMISES.some((pattern) => pattern.test(text));
}

function standardReply(topics) {
  const lines = ['Thank you for letting us know.'];

  if (topics.has('safety')) {
    lines.push(
      'Your safety comes first: our team has been alerted and someone is on the way. If anyone is in immediate danger, please call the emergency services.',
    );
  }
  if (topics.has('room_problem')) lines.push('We are sending our maintenance team to sort out the problem.');
  if (topics.has('noise')) lines.push('We are looking into the noise right away.');
  if (topics.has('late_arrival')) lines.push('We have noted your late arrival and your room will be waiting for you.');
  if (topics.has('early_checkin')) {
    lines.push('We will do our best to have your room ready early and will let you know as soon as it is.');
  }
  if (topics.has('lost_property')) lines.push('We have asked our team to look for your item and will update you.');
  if (topics.has('refund')) {
    lines.push('I have passed your request to our manager, who will review it and get back to you.');
  }
  if (lines.length === 1) lines.push('A member of our team will get back to you shortly.');

  lines.push('Kind regards, Front Desk');
  return lines.join(' ');
}
