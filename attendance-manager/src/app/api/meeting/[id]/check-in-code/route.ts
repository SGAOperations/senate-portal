import { MeetingController } from '@/server/modules/meeting/meeting.controller';
import { requireCapability } from '@/server/auth/api-auth';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireCapability('manageAttendance');
  if (error) return error;
  const { id } = await params;
  return MeetingController.getCheckInCode({ meetingId: id });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireCapability('manageAttendance');
  if (error) return error;
  const { id } = await params;
  return MeetingController.rotateCheckInCode({ meetingId: id });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireCapability('manageAttendance');
  if (error) return error;
  const { id } = await params;
  return MeetingController.closeCheckIn({ meetingId: id });
}
