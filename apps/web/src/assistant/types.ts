export type AssistantToolName =
  | 'searchSeats'
  | 'createReservation'
  | 'listReservationHistory'
  | 'createClassroomApplication'
  | 'getClassroomApplication'
  | 'cancelClassroomApplication'
  | 'createRepairTicket'
  | 'getRepairTicket'
  | 'cancelRepairTicket'

export interface AssistantSlots {
  date?: string
  startHour?: number
  endHour?: number
  roomKeyword?: string
  seatCode?: string
  hasPowerOutlet?: boolean
  purpose?: string
  description?: string
  targetId?: number
  reservationView?: 'history' | 'current'
}

export interface PendingDraft {
  tool: AssistantToolName
  slots: AssistantSlots
  missingFields: string[]
}

export interface ParsedIntent {
  tool: AssistantToolName | null
  slots: AssistantSlots
  missingFields: string[]
  followUpQuestion?: string
  recognizedSummary: string
}

export interface AssistantToolTrace {
  tool: AssistantToolName
  method: 'GET' | 'POST'
  endpoint: string
  params: Record<string, unknown>
  httpStatus?: number
  requestId?: string
}

export interface AssistantResultItem {
  title: string
  status?: string
  meta: string
  link?: string
}

export interface AssistantTurnOutcome {
  kind: 'success' | 'clarification' | 'error' | 'help'
  intentSummary: string
  reply: string
  missingFields: string[]
  pendingDraft: PendingDraft | null
  trace: AssistantToolTrace | null
  items: AssistantResultItem[]
  errorCode?: string
}
