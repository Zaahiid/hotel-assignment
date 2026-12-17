import { fits, requirementsFor } from './allocation.js';
import { CLEANING_DEADLINE, REPAIR_DURATION } from './rules.js';

const UPCOMING_WINDOW = 2 * 60;
const NEARLY_OVERDUE = CLEANING_DEADLINE - 60;

// Order: rooms the notice needs, nearly overdue, wanted by a waiting guest,
// wanted by someone arriving soon, then the oldest.
export function pickRoomsToClean(state, { freeCleaners, canClean, cleanFirst = [] }) {
  if (freeCleaners <= 0) return [];

  const waiting = state.waitingGuests().map(requirementsFor);
  const arriving = state.upcomingArrivals(UPCOMING_WINDOW).map(requirementsFor);
  const suitsAnyone = (room, requirementsList) => requirementsList.some((requirements) => fits(room, requirements));

  return state
    .dirtyRooms()
    .filter(canClean)
    .map((room) => {
      const dirtyFor = state.now - (state.dirtySince.get(room.id) ?? state.now);
      const rank = [
        cleanFirst.includes(room.id) ? 0 : 1,
        dirtyFor >= NEARLY_OVERDUE ? 0 : 1,
        suitsAnyone(room, waiting) ? 0 : 1,
        suitsAnyone(room, arriving) ? 0 : 1,
        -dirtyFor,
      ];
      return { room, rank };
    })
    .sort((a, b) => compareRanks(a.rank, b.rank))
    .slice(0, freeCleaners)
    .map(({ room }) => room);
}

// Unsafe rooms first, then the oldest report.
export function pickNextRepair(state, { canRepair }) {
  const busy = state.repairInProgress && state.now - state.repairInProgress.sentAt < REPAIR_DURATION * 2;
  if (busy) return null;

  const waiting = [...state.brokenRooms]
    .filter(([roomId, report]) => report.repairSentAt === null && canRepair(roomId))
    .sort(([, a], [, b]) => Number(b.unsafe) - Number(a.unsafe) || a.reportedAt - b.reportedAt);

  return waiting.length > 0 ? waiting[0][0] : null;
}

function compareRanks(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}
