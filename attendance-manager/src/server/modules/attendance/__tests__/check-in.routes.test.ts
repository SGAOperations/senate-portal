import {
  createTestGroup,
  deleteTestGroup,
  semesterIdFor,
  signInAsActor,
  testActor,
  uniqueUserFields,
} from '@/test/helpers';
import { prisma } from '@/server/db/prisma';
import { MeetingType } from '@/generated/prisma';
import {
  formatMeetingDateInput,
  parseMeetingDate,
} from '@/lib/datetime/meeting-date-time';
import { MeetingService } from '@/server/modules/meeting/meeting.service';
import { POST as checkInRoute } from '@/app/api/attendance/meeting/[meetingId]/check-in/route';

jest.setTimeout(20000);

const CODE = 'ab12';

function checkIn(meetingId: string, body: unknown) {
  return checkInRoute(
    new Request('http://localhost/api/attendance/meeting/check-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ meetingId }) },
  );
}

async function createMeeting(
  checkInCode: string | null,
  checkInCodeExpiresAt: Date | null,
) {
  const today = parseMeetingDate(formatMeetingDateInput(new Date()));
  const meeting = await prisma.meeting.create({
    data: {
      name: 'Check-In Meeting',
      date: today,
      semesterId: await semesterIdFor(today),
      startTime: new Date(),
      endTime: new Date(Date.now() + 60 * 60 * 1000),
      notes: '',
      type: MeetingType.REGULAR,
      checkInCode,
      checkInCodeExpiresAt,
    },
  });
  return meeting.meetingId;
}

const inThirtySeconds = () => new Date(Date.now() + 30_000);

describe('POST /api/attendance/meeting/[meetingId]/check-in', () => {
  let groupId: string;
  let userId: string;
  let otherUserId: string;
  const meetingIds: string[] = [];

  async function meeting(
    checkInCode: string | null = CODE,
    checkInCodeExpiresAt: Date | null = inThirtySeconds(),
  ) {
    const meetingId = await createMeeting(checkInCode, checkInCodeExpiresAt);
    meetingIds.push(meetingId);
    return meetingId;
  }

  async function statusOf(meetingId: string, forUserId = userId) {
    const attendance = await prisma.attendance.findUnique({
      where: { userId_meetingId: { userId: forUserId, meetingId } },
    });
    return attendance?.status ?? null;
  }

  beforeAll(async () => {
    groupId = (await createTestGroup()).roleId;
    const create = () =>
      prisma.user.create({
        data: {
          ...uniqueUserFields(),
          firstName: 'Check',
          lastName: 'In',
          positionKeys: [groupId],
        },
      });
    userId = (await create()).userId;
    otherUserId = (await create()).userId;
  });

  beforeEach(() => {
    signInAsActor(testActor({ userId, capabilities: ['roster'] }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.attendance.deleteMany({
      where: { meetingId: { in: meetingIds } },
    });
    await prisma.meeting.deleteMany({
      where: { meetingId: { in: meetingIds } },
    });
    await deleteTestGroup(groupId);
  });

  it('accepts the current code and marks the member present', async () => {
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'PRESENT' });
    expect(await statusOf(meetingId)).toBe('PRESENT');
  });

  it('accepts the current code typed in uppercase with spaces', async () => {
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: ` ${CODE.toUpperCase()} ` });
    expect(res.status).toBe(200);
    expect(await statusOf(meetingId)).toBe('PRESENT');
  });

  it('rejects a wrong code', async () => {
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: 'zz99' });
    expect(res.status).toBe(400);
    expect(await statusOf(meetingId)).toBeNull();
  });

  it('rejects the right code once it has expired', async () => {
    const meetingId = await meeting(CODE, new Date(Date.now() - 1));
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(400);
    expect(await statusOf(meetingId)).toBeNull();
  });

  it('rejects the old code after a rotation and accepts the new one', async () => {
    const meetingId = await meeting();
    const rotated = await MeetingService.rotateCheckInCode(meetingId);
    expect(rotated?.checkInCode).not.toBe(CODE);

    const old = await checkIn(meetingId, { code: CODE });
    expect(old.status).toBe(400);
    expect(await statusOf(meetingId)).toBeNull();

    const current = await checkIn(meetingId, { code: rotated?.checkInCode });
    expect(current.status).toBe(200);
    expect(await statusOf(meetingId)).toBe('PRESENT');
  });

  it('rejects every code while check-in is closed', async () => {
    const meetingId = await meeting(null, null);
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(400);
    expect(await statusOf(meetingId)).toBeNull();
  });

  it("rejects another meeting's code", async () => {
    await meeting(CODE);
    const meetingId = await meeting('de45');
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(400);
    expect(await statusOf(meetingId)).toBeNull();
  });

  it('rejects a deleted meeting', async () => {
    const meetingId = await meeting();
    await prisma.meeting.update({
      where: { meetingId },
      data: { deletedAt: new Date() },
    });
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(400);
  });

  it.each([
    {},
    { code: '' },
    { code: 'abc' },
    { code: 'abc12' },
    { code: 'ab!2' },
    null,
  ])('rejects a malformed body %p', async (body) => {
    const meetingId = await meeting();
    const res = await checkIn(meetingId, body);
    expect(res.status).toBe(400);
    expect(await statusOf(meetingId)).toBeNull();
  });

  it('checks in the signed-in member, never a userId from the body', async () => {
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: CODE, userId: otherUserId });
    expect(res.status).toBe(200);
    expect(await statusOf(meetingId)).toBe('PRESENT');
    expect(await statusOf(meetingId, otherUserId)).toBeNull();
  });

  it('refuses someone who is not on the roster', async () => {
    jest.restoreAllMocks();
    signInAsActor(testActor({ userId, capabilities: [] }));
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(403);
    expect(await statusOf(meetingId)).toBeNull();
  });

  it('refuses a roster member with no portal profile', async () => {
    jest.restoreAllMocks();
    signInAsActor(testActor({ userId: null, capabilities: ['roster'] }));
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(403);
  });

  it('refuses a signed-out visitor', async () => {
    jest.restoreAllMocks();
    signInAsActor(null);
    const meetingId = await meeting();
    const res = await checkIn(meetingId, { code: CODE });
    expect(res.status).toBe(401);
  });
});
