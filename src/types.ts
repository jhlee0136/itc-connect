export type Status = 'pending' | 'approved' | 'rejected' | 'suspended';
export type AwayKind = 'brief' | 'vacation' | 'out' | 'trip' | 'training' | 'remote' | 'sick';

export interface Profile {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  department: string | null;
  title: string | null;
  phone_ext: string | null;
  /** 업무 시간(08~19시) 밖에는 대화 푸시를 받지 않음 */
  quiet_after_hours: boolean;
  /** 매주 월요일 아침 업무 요약 알림 */
  weekly_summary?: boolean;
  message_preview?: 'full' | 'sender' | 'off';
  /** 부재 상태: 휴가·외근·출장·교육·재택·병가 */
  away_kind?: AwayKind | null;
  /** 이 날부터(포함) */
  away_from?: string | null;
  /** 이 날까지(포함). 없으면 직접 끌 때까지 */
  away_until?: string | null;
  away_note?: string | null;
  status: Status;
  role: 'member' | 'admin';
  created_at: string;
}

export interface RoomRow {
  id: string;
  kind: 'group' | 'dm';
  name: string;
  description: string | null;
  is_public: boolean;
  last_message_at: string | null;
  last_message_preview: string | null;
  unread: number;
  muted: boolean;
  member_count: number;
  dm_user: { id: string; name: string; avatar_url: string | null; department: string | null } | null;
  my_role: 'owner' | 'member';
}

export interface Message {
  id: string;
  room_id: string;
  sender_id: string | null;
  parent_id: string | null;
  body: string;
  file_path: string | null;
  file_name: string | null;
  file_type: string | null;
  file_size: number | null;
  reply_count: number;
  last_reply_at: string | null;
  edited_at: string | null;
  created_at: string;
}

export interface Reaction {
  message_id: string;
  user_id: string;
  emoji: string;
}

export type TaskStatus = 'todo' | 'doing' | 'review' | 'done';
export type Priority = 'low' | 'normal' | 'high' | 'urgent';

export type ProjectColor = 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'teal' | 'gray';

/** 업무 분류(프로젝트). 승인된 사람 모두가 보고 고를 수 있다 */
export interface TaskProject {
  id: string;
  name: string;
  description: string;
  color: ProjectColor;
  archived: boolean;
  created_by: string | null;
  created_at: string;
}

export interface Task {
  id: string;
  /** 예전에 대화방에서 만든 업무만 값이 있다. 새 업무는 항상 비어 있다 */
  room_id: string | null;
  project_id: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  assignee_id: string | null;
  created_by: string | null;
  due_at: string | null;
  source_message_id: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  /** 목록에서만 함께 읽는 세부 할 일 완료 여부 */
  task_checklist?: { done: boolean }[];
}

export interface TaskComment {
  id: string;
  task_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
}

export interface TaskActivity {
  id: number;
  task_id: string;
  actor_id: string | null;
  kind: string;
  detail: string | null;
  created_at: string;
}

export interface TaskDocVersion {
  id: string;
  doc_id: string;
  task_id: string;
  version: number;
  file_path: string;
  file_name: string;
  file_type: string;
  file_size: number;
  note: string;
  uploaded_by: string | null;
  created_at: string;
}

export interface TaskDoc {
  id: string;
  task_id: string;
  title: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  latest_version: number;
  locked_by: string | null;
  locked_at: string | null;
  task_doc_versions: TaskDocVersion[];
}

export interface Notice {
  id: string;
  room_id: string;
  author_id: string | null;
  title: string;
  body: string;
  created_at: string;
}

export interface Poll {
  id: string;
  room_id: string;
  created_by: string | null;
  question: string;
  multiple: boolean;
  closes_at: string | null;
  closed: boolean;
  created_at: string;
}

export interface PollOption {
  id: string;
  poll_id: string;
  label: string;
  position: number;
}

export interface EventRow {
  id: string;
  room_id: string | null;
  created_by: string | null;
  title: string;
  description: string;
  location: string | null;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  scope: 'personal' | 'dept';
  department: string | null;
  source_message_id: string | null;
  source_room_id: string | null;
}

export interface Rsvp {
  event_id: string;
  user_id: string;
  status: 'yes' | 'maybe' | 'no';
}

export interface LunchGroup {
  id: string;
  created_by: string;
  place_name: string;
  place_id: string | null;
  place_address: string | null;
  place_url: string | null;
  note: string;
  meet_at: string;
  max_members: number | null;
  /** 장소 투표 중이면 true. 마감하면 place_* 가 정해진다 */
  voting: boolean;
  /** 공개 범위: team = 같은 부서만, open = 누구나, invite = 초대한 사람만 */
  scope: LunchScope;
  /** 팀 점심이면 만든 사람의 부서 (서버가 정함) */
  department: string | null;
  created_at: string;
}
export type LunchScope = 'team' | 'open' | 'invite';

export interface Noti {
  id: number;
  user_id: string;
  actor_id: string | null;
  type: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  /** 숨긴 알림 (목록에서 뺌) */
  hidden_at?: string | null;
  created_at: string;
}
