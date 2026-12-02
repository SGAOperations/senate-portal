import { NextResponse } from 'next/server';
import { AttendanceController } from '@/server/modules/attendance/attendance.controller';
import { requireCapability } from '@/server/auth/api-auth';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> },
) {
  const auth = await requireCapability('roster');
  if (auth.error) return auth.error;
  if (!auth.actor.user) {
    return NextResponse.json(
      { error: 'Finish setting up your profile before checking in' },
      { status: 403 },
    );
  }
  const { meetingId } = await params;
  return AttendanceController.checkInWithCode(
    request,
    meetingId,
    auth.actor.user.userId,
  );
}
