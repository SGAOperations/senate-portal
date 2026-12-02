import { randomUUID } from 'node:crypto';
import {
  STAFF_CAPABILITIES,
  semesterIdFor,
  signInAsActor,
  testActor,
} from '@/test/helpers';
import { prisma } from '@/server/db/prisma';
import { MeetingType } from '@/generated/prisma';
import {
  formatMeetingDateInput,
  parseMeetingDate,
} from '@/lib/datetime/meeting-date-time';
import {
  GET as getCheckInCodeRoute,
  POST as rotateCheckInCodeRoute,
  DELETE as closeCheckInRoute,
} from '@/app/api/meeting/[id]/check-in-code/route';
import { CHECK_IN_CODE_TTL_MS } from '../check-in-code';

jest.setTimeout(20000);

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const request = () => new Request('http://localhost/api/meeting');

function signInAs(who: 'staff' | 'member') {
  signInAsActor(
    testActor({
      capabilities: who === 'staff' ? STAFF_CAPABILITIES : ['roster'],
    }),
  );
}

async function storedCode(meetingId: string) {
  const meeting = await prisma.meeting.findUniqueOrThrow({
    where: { meetingId },
    select: { checkInCode: true },
  });
  return meeting.checkInCode;
}

async function storedExpiry(meetingId: string) {
  const meeting = await prisma.meeting.findUniqueOrThrow({
    where: { meetingId },
    select: { checkInCodeExpiresAt: true },
  });
  return meeting.checkInCodeExpiresAt;
}

describe('/api/meeting/[id]/check-in-code', () => {
  let meetingId: string;

  beforeEach(async () => {
    const today = parseMeetingDate(formatMeetingDateInput(new Date()));
    const meeting = await prisma.meeting.create({
      data: {
        name: 'Check-In Code Meeting',
        date: today,
        semesterId: await semesterIdFor(today),
        startTime: new Date(),
        endTime: new Date(Date.now() + 60 * 60 * 1000),
        notes: '',
        type: MeetingType.REGULAR,
      },
    });
    meetingId = meeting.meetingId;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.meeting.delete({ where: { meetingId } });
  });

  it('starts with check-in closed', async () => {
    signInAs('staff');
    const res = await getCheckInCodeRoute(request(), idParams(meetingId));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      checkInCode: null,
      checkInCodeExpiresAt: null,
    });
  });

  it('creates and stores a code that expires in 30 seconds', async () => {
    signInAs('staff');
    const before = Date.now();
    const res = await rotateCheckInCodeRoute(request(), idParams(meetingId));
    expect(res.status).toBe(200);
    const { checkInCode, checkInCodeExpiresAt } = await res.json();
    expect(checkInCode).toMatch(/^[0-9a-z]{4}$/);
    expect(await storedCode(meetingId)).toBe(checkInCode);

    const expiresAt = new Date(checkInCodeExpiresAt).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + CHECK_IN_CODE_TTL_MS);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + CHECK_IN_CODE_TTL_MS);
    expect((await storedExpiry(meetingId))?.getTime()).toBe(expiresAt);
  });

  it('keeps the same code until it expires', async () => {
    signInAs('staff');
    const rotated = await (
      await rotateCheckInCodeRoute(request(), idParams(meetingId))
    ).json();
    const read = await (
      await getCheckInCodeRoute(request(), idParams(meetingId))
    ).json();
    expect(read).toEqual(rotated);
  });

  it('replaces an expired code when read', async () => {
    signInAs('staff');
    const old = await (
      await rotateCheckInCodeRoute(request(), idParams(meetingId))
    ).json();
    await prisma.meeting.update({
      where: { meetingId },
      data: { checkInCodeExpiresAt: new Date(Date.now() - 1) },
    });

    const before = Date.now();
    const read = await (
      await getCheckInCodeRoute(request(), idParams(meetingId))
    ).json();
    expect(read.checkInCode).toMatch(/^[0-9a-z]{4}$/);
    expect(read.checkInCodeExpiresAt).not.toBe(old.checkInCodeExpiresAt);
    expect(
      new Date(read.checkInCodeExpiresAt).getTime(),
    ).toBeGreaterThanOrEqual(before + CHECK_IN_CODE_TTL_MS);
    expect(await storedCode(meetingId)).toBe(read.checkInCode);
  });

  it('does not reopen a closed check-in when read', async () => {
    signInAs('staff');
    await rotateCheckInCodeRoute(request(), idParams(meetingId));
    await closeCheckInRoute(request(), idParams(meetingId));
    const read = await (
      await getCheckInCodeRoute(request(), idParams(meetingId))
    ).json();
    expect(read).toEqual({ checkInCode: null, checkInCodeExpiresAt: null });
  });

  it('replaces the old code when rotated', async () => {
    signInAs('staff');
    const first = await (
      await rotateCheckInCodeRoute(request(), idParams(meetingId))
    ).json();
    let second = first;
    while (second.checkInCode === first.checkInCode) {
      second = await (
        await rotateCheckInCodeRoute(request(), idParams(meetingId))
      ).json();
    }
    expect(await storedCode(meetingId)).toBe(second.checkInCode);
  });

  it('clears the code when check-in is closed', async () => {
    signInAs('staff');
    await rotateCheckInCodeRoute(request(), idParams(meetingId));
    const res = await closeCheckInRoute(request(), idParams(meetingId));
    expect(res.status).toBe(200);
    expect(await storedCode(meetingId)).toBeNull();
    expect(await storedExpiry(meetingId)).toBeNull();
  });

  it('answers 404 for a missing or deleted meeting', async () => {
    signInAs('staff');
    const missing = await rotateCheckInCodeRoute(
      request(),
      idParams(randomUUID()),
    );
    expect(missing.status).toBe(404);

    await prisma.meeting.update({
      where: { meetingId },
      data: { deletedAt: new Date() },
    });
    const deleted = await rotateCheckInCodeRoute(
      request(),
      idParams(meetingId),
    );
    expect(deleted.status).toBe(404);
    expect(await storedCode(meetingId)).toBeNull();
  });

  it('refuses members', async () => {
    signInAs('member');
    const responses = await Promise.all([
      getCheckInCodeRoute(request(), idParams(meetingId)),
      rotateCheckInCodeRoute(request(), idParams(meetingId)),
      closeCheckInRoute(request(), idParams(meetingId)),
    ]);
    expect(responses.map((res) => res.status)).toEqual([403, 403, 403]);
    expect(await storedCode(meetingId)).toBeNull();
  });
});
