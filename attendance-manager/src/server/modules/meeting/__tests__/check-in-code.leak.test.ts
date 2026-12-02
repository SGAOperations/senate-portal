import { NextRequest } from 'next/server';
import {
  STAFF_CAPABILITIES,
  createTestGroup,
  deleteTestGroup,
  semesterIdFor,
  signInAsActor,
  testActor,
  uniqueUserFields,
} from '@/test/helpers';
import { prisma } from '@/server/db/prisma';
import { AttendanceStatus, MeetingType } from '@/generated/prisma';
import {
  formatMeetingDateInput,
  parseMeetingDate,
} from '@/lib/datetime/meeting-date-time';
import { MeetingService } from '../meeting.service';
import { AttendanceService } from '@/server/modules/attendance/attendance.service';
import { GET as listMeetingsRoute } from '@/app/api/meeting/route';
import {
  GET as getMeetingRoute,
  PUT as updateMeetingRoute,
} from '@/app/api/meeting/[id]/route';
import { GET as upcomingMeetingsRoute } from '@/app/api/meeting/upcoming/route';
import { GET as meetingsByDateRoute } from '@/app/api/meeting/by-date/route';
import { GET as userAttendanceRoute } from '@/app/api/attendance/user/[userId]/route';

jest.setTimeout(20000);

function leaksCheckInCode(body: unknown) {
  const json = JSON.stringify(body);
  return (
    json.includes('"checkInCode"') || json.includes('checkInCodeExpiresAt')
  );
}

describe('check-in code stays out of other responses', () => {
  let groupId: string;
  let userId: string;
  let meetingId: string;

  beforeAll(async () => {
    groupId = (await createTestGroup()).roleId;
    userId = (
      await prisma.user.create({
        data: {
          ...uniqueUserFields(),
          firstName: 'Leak',
          lastName: 'Check',
          positionKeys: [groupId],
        },
      })
    ).userId;

    const today = parseMeetingDate(formatMeetingDateInput(new Date()));
    meetingId = (
      await prisma.meeting.create({
        data: {
          name: 'Leak Check Meeting',
          date: today,
          semesterId: await semesterIdFor(today),
          startTime: new Date(),
          endTime: new Date(Date.now() + 60 * 60 * 1000),
          notes: '',
          type: MeetingType.REGULAR,
        },
      })
    ).meetingId;
    await AttendanceService.createAttendance({
      userId,
      meetingId,
      status: AttendanceStatus.PENDING,
    });
    await MeetingService.rotateCheckInCode(meetingId);
  });

  beforeEach(() => {
    signInAsActor(testActor({ userId, capabilities: STAFF_CAPABILITIES }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.attendance.deleteMany({ where: { meetingId } });
    await prisma.meeting.delete({ where: { meetingId } });
    await deleteTestGroup(groupId);
  });

  it('is open with a code for these tests', async () => {
    const meeting = await prisma.meeting.findUniqueOrThrow({
      where: { meetingId },
      select: { checkInCode: true },
    });
    expect(meeting.checkInCode).toMatch(/^[0-9a-z]{4}$/);
  });

  it('is left out of GET /api/meeting', async () => {
    const body = await (await listMeetingsRoute()).json();
    expect(
      body.some((m: { meetingId: string }) => m.meetingId === meetingId),
    ).toBe(true);
    expect(leaksCheckInCode(body)).toBe(false);
  });

  it('is left out of GET /api/meeting/[id]', async () => {
    const res = await getMeetingRoute(new Request('http://localhost'), {
      params: Promise.resolve({ id: meetingId }),
    });
    const body = await res.json();
    expect(body.meetingId).toBe(meetingId);
    expect(leaksCheckInCode(body)).toBe(false);
  });

  it('is left out of PUT /api/meeting/[id]', async () => {
    const res = await updateMeetingRoute(
      new Request('http://localhost', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: 'updated' }),
      }),
      { params: Promise.resolve({ id: meetingId }) },
    );
    expect(res.status).toBe(200);
    expect(leaksCheckInCode(await res.json())).toBe(false);
  });

  it('is left out of GET /api/meeting/upcoming and /by-date', async () => {
    expect(leaksCheckInCode(await (await upcomingMeetingsRoute()).json())).toBe(
      false,
    );
    expect(leaksCheckInCode(await (await meetingsByDateRoute()).json())).toBe(
      false,
    );
  });

  it("is left out of the meeting inside a member's attendance", async () => {
    const res = await userAttendanceRoute(new NextRequest('http://localhost'), {
      params: Promise.resolve({ userId }),
    });
    const body = await res.json();
    expect(body[0].meeting.meetingId).toBe(meetingId);
    expect(leaksCheckInCode(body)).toBe(false);
  });
});
