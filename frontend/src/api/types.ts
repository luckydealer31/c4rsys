export type User = {
  public_id: string;
  username: string | null;
  username_changed_at: string | null;
  first_name: string;
  last_name: string;
  middle_name: string;
  has_full_name: boolean;
  avatar: string | null;
  email: string | null;
  birth_date: string | null;
  contact_email: string;
  contact_phone: string;
  /** The documents of the person, each of a chosen kind; none is required (customer's remarks
   * of 25–26.11.2026). */
  documents: ProfileDocument[];
  language: string;
  theme: "system" | "light" | "dark";
  /** Personal time zone of the interface; empty — the device's. */
  timezone: string;
  /** The order of the tabs of sections the user has put: the section — the keys of its tabs. */
  tab_orders?: Record<string, string[]>;
  /** What the user has narrowed lists by: the name of a list — its look. */
  list_looks?: Record<string, object>;
};

export type ProfileDocument = {
  type: "passport" | "national_id" | "driver_license" | "other";
  title: string;
  number: string;
  issued_on: string | null;
  expires_on: string | null;
  issued_by: string;
  categories: string[];
};

export type CompanySummary = {
  public_id: string;
  display_name: string;
  logo: string | null;
  setup: { profile: boolean; finance: boolean };
};

/** An application of the company's own: only its card and the address of its page. */
export type OwnApp = {
  id: string;
  name: string;
  description: string;
  url: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  version: number;
  /** What its program may read, and its key: told only to those who manage the applications. */
  data_access: AppDataChoice | null;
  key: { hint: string; created_at: string; last_used_at: string | null } | null;
};

/** § 25.7.5: the kinds of data an application may be let to read. */
export type AppData =
  | "clients"
  | "client_documents"
  | "counterparties"
  | "vehicles"
  | "rentals"
  | "orders"
  | "service"
  | "tyres"
  | "warehouse";

/** A kind of data → the codes of its fields; a kind that is not here is closed. */
export type AppDataChoice = Partial<Record<AppData, string[]>>;

/** The reference of the codes for developers, open to everybody. */
export type DataReference = {
  sections: {
    name: string;
    data: AppData;
    /** The application of c4rsys the data belong to. */
    module: ContextType | null;
    states: string[];
    codes: {
      code: string;
      type: string;
      example: unknown;
      values: string[];
      group: "always" | "main" | "contacts" | "documents" | "money";
      /** The list whose lines have this value. */
      within: string | null;
    }[];
  }[];
  page: { default: number; max: number };
  requests_an_hour: number;
};

export type Company = CompanySummary & {
  timezone: string | null;
  modules?: string[]; // § 4.1.9: the connected applications (decision of 16.11.2026)
  own_apps?: OwnApp[]; // § 25.7.4: the company's own applications (decisions of 28.12.2026)
  main_currency: string | null;
  created_at: string;
  version: number;
  setup_completed_at: string | null;
  context_types: ContextType[];
  // Optional profile data (§ 3.1.5).
  legal_name: string;
  country: string;
  legal_form: string;
  /** A detail of the company: its name («ИНН») and its number; by the ID it stands in the
   * public card. */
  identifiers: { id?: string; type: string; value: string }[];
  legal_address: string;
  actual_address: string;
  phone: string;
  /** Whose number it is; further numbers with such captions (decision of 14.11.2026). */
  phone_label: string;
  extra_phones: { number: string; label: string }[];
  /** The contacts of the company, each of a kind chosen from a list, with an optional caption
   * of whose it is (customer's decisions of 01.01.2027). The first phone and the first email
   * among them stand in `phone` and `email` too. */
  contacts: CompanyContact[];
  email: string;
  website: string;
  description: string;
  /** § 3.1.8: additional profile fields made public. */
  public_fields: string[];
  /** How many of the public fields stand in the first column of the public card; null — a card
   * put together before the columns (customer's decision of 31.12.2026). */
  public_split: number | null;
  /** § 3.6.1: set while the company is deactivated. */
  deactivated_at: string | null;
  employment?: {
    id: string;
    position_code: string;
    position_name: string;
    is_top_authority: boolean;
    is_owner: boolean;
    has_full_rights: boolean;
  };
};

/** An owner seen by the owners (§ 3.3.6) or a party before acceptance (§ 2.2.4, § 3.1.8). */
export type PartyCard =
  | { type: "user"; public_id: string; first_name?: string; last_name?: string; username?: string }
  | {
      type: "company";
      public_id: string;
      display_name: string;
      logo?: string | null;
      country?: string;
      /** Fields the company made public (§ 3.1.8, § 3.5.3). */
      public?: Record<string, unknown>;
    };

export type ShareTransfer = {
  id: string;
  company: { public_id: string; display_name: string };
  state: "pending" | "completed" | "declined" | "cancelled" | "expired";
  sender: PartyCard;
  recipient: PartyCard;
  percent: string;
  successor: PartyCard | null;
  policy_mode: string;
  policy_percent: string | null;
  approvals: { id: string; role: string; party: string; state: string; decided_at: string | null }[];
  created_at: string;
  expires_at: string;
  decided_at: string | null;
};

export type OwnershipPolicy = {
  transfer_mode: "none" | "all" | "percent";
  transfer_percent: string | null;
  state_mode: "unset" | "none" | "all" | "percent";
  state_percent: string | null;
  version: number;
};

export type OwnerSeat = {
  id: string;
  state: "prepared" | "active" | "ended";
  position_id: string;
  is_top_authority: boolean;
  limit: RightSpec[];
  holder: {
    employment_id: string;
    state: string;
    public_id: string | null;
    first_name: string;
    last_name: string;
    rights: RightSpec[];
  } | null;
  pending_invitation: {
    id: string;
    target: PartyCard | null;
    rights: RightSpec[];
    expires_at: string;
  } | null;
  version: number;
  owner?: PartyCard;
};

export type OwnersView = {
  owners: { owner: PartyCard; percent: string; since: string; is_top_authority: boolean }[];
  history: { owner: PartyCard; percent: string; valid_from: string; valid_to: string | null }[];
  transfers: ShareTransfer[];
  policy: OwnershipPolicy;
  seats: OwnerSeat[];
  me: { is_owner: boolean; percent: string | null; is_top_authority: boolean; public_id: string };
};

export type Holding = {
  seat: OwnerSeat;
  company: PartyCard;
  percent: string | null;
  owners: { owner: PartyCard; percent: string }[];
  is_top_authority: boolean;
};

export type StateRequest = {
  id: string;
  kind: "deactivate" | "restore";
  state: string;
  created_at: string;
  decided_at: string | null;
  mode: string;
  percent: string | null;
  approved_percent: string;
  satisfied: boolean;
  owners: { owner: PartyCard; percent: string; decision: string | null }[];
  history: { party: string; decision: string; decided_at: string; counted: boolean }[];
};

export type CompanyState = {
  deactivated_at: string | null;
  blockers: string[];
  policy: { configured: string; mode: string; percent: string | null };
  request: StateRequest | null;
  can_manage: boolean;
};

export type OwnershipRequests = {
  transfers: {
    approval_id: string;
    role: string;
    party: PartyCard;
    company: PartyCard;
    transfer: ShareTransfer;
  }[];
  states: {
    request_id: string;
    kind: "deactivate" | "restore";
    party: PartyCard;
    party_key: string;
    company: PartyCard;
    request: StateRequest;
    blockers: string[];
  }[];
  outgoing: ShareTransfer[];
};

export type StartedFlow = { flow: string; resend_after_seconds: number; code_ttl_seconds: number };

export type Session = {
  id: string;
  created_at: string;
  last_activity_at: string;
  user_agent: string;
  ip: string | null;
  current: boolean;
};

export type ContextType = "rental" | "service" | "tyres" | "warehouse";

export type Location = {
  id: string;
  name: string;
  timezone: string | null;
  address: string;
  state: "draft" | "active" | "deactivated";
  version: number;
  schedule: Schedule & { version: number };
  contexts: {
    id: string;
    type: ContextType;
    state: string;
    ready: boolean;
    /** § 4.2.4: the source of the schedule in force; `version` is 0 while it inherits. */
    schedule: { source: "location" | "own"; version: number; own: Schedule | null };
  }[];
};

/** Weekly intervals in the local time of the location and exceptions on dates (§ 22.1.6). */
export type ScheduleInterval = { from: string; to: string };
export type Schedule = {
  weekly: Record<string, ScheduleInterval[]>;
  exceptions: { date: string; intervals: ScheduleInterval[] }[];
};

/** A future operation outside the schedule (§ 22.1.6). */
export type ScheduleConflict = {
  object_type: "rental" | "service_operation";
  object_id: string;
  number: string;
  role: "issue" | "return" | "start" | "end";
  at: string;
  context_type: ContextType;
};

export type CashAccount = {
  id: string;
  name: string;
  type: "cash" | "bank";
  currency: string;
  state: "active" | "archived";
  version: number;
  /** Shown with the right to view the account's money (§ 23.2.7). */
  balance?: string;
};

/** Income or expense article (§ 17.2.8): a starting one is translated by `code` while `name`
 * is empty. */
export type FinanceArticle = {
  id: string;
  kind: "income" | "expense";
  code: string | null;
  name: string | null;
  state: "active" | "archived";
  used: boolean;
  version: number;
};

export type Scope = "all" | string[];

export type RightSpec = {
  type: "set" | "grant" | "deny";
  set?: string;
  permission?: string;
  locations: Scope;
  contexts: Scope;
  cash_accounts: Scope;
};

/** The request to the owner of a managed vehicle seen by the company (§ 8.3.1, § 8.3.14). */
export type OwnerRequest = {
  id: string;
  state: "open" | "awaiting_rest" | "complete" | "cancelled" | "superseded" | "expired";
  target: string;
  by_phone: boolean;
  created_at: string;
  expires_at: string;
  answers: { question: "link" | "ownership" | "management"; answer: boolean; at: string; by: string }[];
  ownership_dispute: boolean;
  /** Why the request was closed by the company, e.g. the declared owner changed. */
  closed_reason?: string;
};

/** The same request seen by the owner. */
export type IncomingOwnerRequest = {
  /** The management these answers confirmed lasts: the consent may be taken back. */
  consent_active?: boolean;
  id: string;
  state: "open" | "complete" | "cancelled" | "superseded" | "expired";
  company: {
    public_id: string;
    display_name: string;
    /** What the company made public (§ 3.5.3); the empty fields are left out. */
    public?: Record<string, string | { type: string; value: string }[] | { kind: string; value: string; label: string }>;
  };
  vehicle: { vehicle_id: string; make: string; model: string; year: number | null; plate: string; vin: string };
  created_at: string;
  expires_at: string;
  answers: Partial<Record<"link" | "ownership" | "management", boolean>>;
  /** The link with the company is there already: it is not asked again. */
  linked?: boolean;
  /** The ownership of the vehicle is confirmed already: it is not asked again. */
  owned?: boolean;
  /** The owner's documents of the vehicle he may pass with the answer that confirms the
   * management. */
  documents: PassableDocument[];
};

export type PassableDocument = {
  id: string;
  name: string;
  number: string;
  issued_by: string;
  valid_from: string | null;
  valid_until: string | null;
  has_file: boolean;
};

/** A request to link a card with a c4rsys profile and the link it became (§ 6.2.5–6.3, К4). */
export type ProfileLink = {
  id: string;
  state: "pending" | "accepted" | "declined" | "cancelled" | "expired" | "broken";
  profile: "person" | "company";
  target: string;
  by_phone: boolean;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  broken_at: string | null;
  broken_initiator: "" | "company" | "client";
  broken_reason: string;
  linked_profile: { public_id: string; name: string } | null;
  shared: Record<string, unknown>;
  shared_at: string | null;
  /** What the card holds now for each given value (customer's remark of 25.11.2026). */
  compare: Record<string, SharedCompare>;
  card_id: string;
  access_revoked_at: string | null;
  access_revoke_reason: string;
};

/** Fresh data the holder of a linked profile gave (§ 6.4.4), seen by the company. */
export type DataRequest = {
  id: string;
  link_id: string;
  state: "pending" | "accepted" | "declined" | "cancelled" | "expired";
  occasion: string;
  created_at: string;
  decided_at: string | null;
  shared: Record<string, unknown>;
  shared_at: string | null;
  compare: Record<string, SharedCompare>;
};

/** A value given by a profile against the card: the card has it, nothing there, another value,
 * or no such field. */
export type SharedCompare = { current: unknown; status: "same" | "empty" | "different" | "absent" };

/** The same request seen by its recipient: who asks and what may be given. */
export type IncomingLink = {
  id: string;
  state: ProfileLink["state"];
  company: { public_id: string; display_name: string };
  card_type: "client" | "counterparty" | "investor";
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  broken_at: string | null;
  available: Record<string, unknown>;
  shared: Record<string, unknown>;
};

export type Invitation = {
  id: string;
  state: "pending" | "accepted" | "declined" | "cancelled" | "expired";
  employment_id: string;
  position: { id: string; code: string; name: string };
  rights: RightSpec[];
  created_at: string;
  expires_at: string;
  company?: { public_id: string; display_name: string };
  data_given?: { required: string[]; optional: string[] };
};

export type OrgNode = { type: "employee" | "department"; id: string };

export type Employee = {
  id: string;
  state: "invited" | "active" | "blocked" | "terminated";
  position: {
    id: string;
    code: string;
    name: string;
    is_top_authority: boolean;
    is_dedicated?: boolean;
  };
  user: {
    public_id: string;
    first_name: string;
    last_name: string;
    middle_name: string | null;
    email: string | null;
    photo?: string | null;
    phone?: string | null;
    /** The contacts are shown hidden in part to this viewer (§ 24.4.3). */
    contacts_masked: boolean;
  } | null;
  started_at: string | null;
  /** Work contacts, kept apart from the contacts used to sign in (§ 5.1.7). */
  work_email: string;
  work_phone: string;
  /** The birth date of the card: taken from the profile on acceptance when its user gives it,
   * changed by the company afterwards (customer's decisions of 31.12.2026). */
  birth_date: string | null;
  responsibles: OrgNode[];
  departments: { id: string; name: string }[];
  termination: { at: string; reason: string } | null;
  version: number;
  rights: (RightSpec & {
    id: string;
    permissions: string[];
    granted_at: string;
    /** § 23.1.3: the set changed since the assignment; applied only by a separate action. */
    set_update?: { added: string[]; removed: string[] } | null;
  })[];
  /** Rights held through the owner's seat, in the same form as `rights`. */
  owner_seat_rights: Employee["rights"];
  invitation: Invitation | null;
  /** § 23.3.5: especially broad rights waiting for the director's confirmation. */
  rights_requests?: RightsRequest[];
};

/** A request of especially broad rights (§ 23.3.5, block 14). */
export type RightsRequest = {
  id: string;
  state: "pending" | "confirmed" | "declined" | "cancelled" | "outdated";
  employee: { employment_id: string; name: string; public_id: string | null; state: string };
  rights: (RightSpec & { permissions: string[] })[];
  replaces: string[];
  initiated_by: { name: string; employment_id: string };
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  note: string;
};

/** A system or own permission set (§ 23.1.5, § 23.1.14). `code` is the code of a system set or
 * the id of an own one. */
export type PermissionSetEntry = {
  code: string;
  id: string;
  is_system: boolean;
  name: string;
  based_on: string | null;
  archived: boolean;
  permissions: string[];
  version: number;
};

/** Holders of a set and what applying the current set would change (§ 23.1.3). */
export type SetHolders = {
  set: PermissionSetEntry;
  holders: {
    employment_id: string;
    name: string;
    public_id: string | null;
    state: string;
    assignment_id: string;
    scope: RightSpec;
    added: string[];
    removed: string[];
    broad: boolean;
    own: boolean;
  }[];
};

/** An entry of the positions handbook (§ 5.1.5). */
export type PositionEntry = {
  id: string;
  code: string;
  name: string;
  is_dedicated: boolean;
  employees: number;
};

/** The organisation structure (§ 5.2). */
export type OrgStructure = {
  top: string | null;
  departments: { id: string; name: string; parent: OrgNode; members: string[]; version: number }[];
  links: { subordinate: string; responsible: OrgNode }[];
  employees: {
    id: string;
    name: string;
    state: Employee["state"];
    position: { id: string; code: string; name: string };
    is_top_authority: boolean;
    linked: boolean;
  }[];
};

export type PermissionCatalog = {
  sets: PermissionSetEntry[];
  permissions: string[];
  /** The section of each permission, to group them in the editors. */
  sections: Record<string, string>;
  /** Codes and system sets of especially broad rights (§ 23.3.5). */
  broad: string[];
  broad_sets: string[];
};

export type Readiness = {
  company: { items: Record<string, boolean>; ready: boolean };
  locations: {
    id: string;
    name: string;
    missing: string[];
    contexts: { id: string; type: ContextType; ready: boolean; missing: string[] }[];
  }[];
  first_operation_ready: boolean;
  /** Completion of each section of the wizard (§ 22.1.4–22.1.12). */
  sections: Record<string, boolean>;
  choices: { employees?: "alone"; documents?: "none" };
};

export type JournalEntry = {
  id: string;
  occurred_at: string;
  actor: { user_id: string | null; name: string; employment_id: string | null };
  action: string;
  object: { type: string; id: string };
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  details_hidden: boolean;
  reason: string;
  result: string;
};

export type PriceRange = { from: number; to: number | null; rate: string };

/** A range of a tariff: the bounds; the price is set for each vehicle (decision of 11.11.2026). */
export type TariffRange = { from: number; to: number | null; rate: string | null };

export type Tariff = {
  id: string;
  version: number;
  name: string;
  currency: string;
  unit: string;
  day_mode: string | null;
  day_boundary: string | null;
  all_locations: boolean;
  locations: string[];
  ranges: TariffRange[];
  state: "active" | "archived";
};

export type VehicleTerms = {
  vehicle_card_id: string;
  mileage_unit: string;
  currency: string;
  version: number;
  rates: { from: number; rate: string }[];
  mileage: { mode: "unlimited" | "included"; included_per_unit: string | null; overage_price: string | null };
  deposit: { required: boolean; amount: string | null; hold_days: number | null };
};

/** A tariff as it was fixed in a rental (§ 13.6.1); the full answer of the server (audit item 42). */
export type TariffSnapshot = {
  tariff_id: string;
  tariff_version: number;
  name: string;
  state: string;
  currency: string;
  currency_minor_units: number;
  unit: string;
  day_mode: string;
  day_boundary: string | null;
  all_locations: boolean;
  locations: string[];
  ranges: PriceRange[];
  vehicle_terms: Pick<VehicleTerms, "mileage_unit" | "mileage" | "deposit" | "rates">;
};

export type Vehicle = {
  id: string;
  vehicle_id: string;
  name: string;
  relation: string;
  location_id: string | null;
  odometer_unit: "km" | "mi";
  contexts: string[];
  state: string;
  version: number;
  /** `accumulated` — the mileage kept over odometer replacements (§ 8.2.13). */
  odometer: { value: string; unit: string; measured_at: string; accumulated?: string } | null;
  rental_readiness: { ready: boolean; missing: string[] };
  /** Nothing was ever done with the vehicle: its card may be taken away as created by mistake. */
  untouched?: boolean;
  /** The manual restriction acting now or the next one (§ 8.8). */
  restriction?: VehicleRestriction | null;
  characteristics: VehicleCharacteristics;
  /** On a warehouse as a stock item (§ 8.1.5); null — in the garage. */
  storage: { context_id: string; location_id: string; since: string | null } | null;
  /** Cost of acquisition of an own vehicle, for payback (§ 21.4.2; decision О-3). */
  acquisition?: { cost: string; currency: string } | null;
  /** Declared owner (§ 8.3.13); unconfirmed until the owner answers the request. */
  owner: {
    kind: "company" | "profile" | "person" | "organization" | "client" | "counterparty" | "none";
    lookup: string;
    name: string;
    /** A person's name apart (customer's remark of 25.11.2026); «name» is them joined. */
    last_name?: string;
    first_name?: string;
    middle_name?: string;
    contact: string;
    /** In one line (customer's decision of 23.11.2026). */
    address?: string;
    /** Three «yes» to the request of § 8.3.1. */
    confirmed: boolean;
    /** The owner took his consent to the management back and nothing was done about it yet. */
    withdrawn_at?: string | null;
    ownership_confirmed?: boolean;
    /** The request is sent and not answered in full yet. */
    waiting?: boolean;
    /** A refusal of the link or the management (§ 8.3.3). */
    conflict?: boolean;
    company?: { public_id: string; display_name: string; legal_name: string };
    client?: { id: string; name: string; kind?: "person" | "company" };
    /** The owner of a managed vehicle as a counterparty (customer's decision of 25.11.2026). */
    counterparty?: { id: string; name: string; kind: "person" | "company" };
    /** «ownership_change» — declared by the system after the ownership passed (§ 8.3.10). */
    source?: string;
  } | null;
  /** Kinds of identifiers in open conflicts (§ 8.6.1). */
  identifier_conflict_kinds?: string[];
  /** Only in the detail of a card (block 12). */
  identifier_conflicts?: IdentifierConflictMark[];
  confirmed_fields?: string[];
  factory_fields?: string[];
  working_values?: Record<string, WorkingValue>;
  proposals?: CharacteristicProposal[];
  /** В-12.2: whether the company changes the shared values (it is the owner or alone). */
  changes_global?: boolean;
  /** В-12.2: the characteristics where the owner's data are newer than the card's. */
  owner_data_newer?: string[];
  /** В-12.3: disputes of ownership or management — the number of the conflict only. */
  operational_disputes?: { number: number; open: boolean; opened_at: string; closed_at: string | null }[];
  pending_local_merge?: { vehicle_id: string; cards: { id: string; name: string }[] } | null;
  merge_candidates?: { id: string; name: string; relation: string }[];
  merged_cards?: { id: string; name: string; vehicle_id: string; merged_at: string | null }[];
  merged_into?: { id: string; name: string } | null;
  /** Block 12, part Б — only in the detail of a card. */
  periods?: VehiclePeriod[];
  owners_history?: {
    owner: "this_company" | "company" | "person";
    name: string;
    started_at: string;
    ended_at: string | null;
    started_approx: boolean;
    ended_approx: boolean;
    basis: string;
    reversed: boolean;
  }[];
  plates_history?: { number: string; country: string; region: string; valid_from: string; valid_to: string | null }[];
  archive?: { at: string | null; reason: string } | null;
  disposal?: { kind: string; reason: string; at: string } | null;
  odometer_replacements?: {
    id: string;
    replaced_at: string;
    old_final: string;
    new_start: string;
    unit: string;
    accumulated: string;
  }[];
  odometer_unit_history?: {
    id: string;
    method: "relabel" | "convert";
    from_unit: string;
    to_unit: string;
    reason: string;
    changed_at: string;
    count: number;
  }[];
  disclosure?: {
    categories: string[];
    all: string[];
    confirmed_since: string | null;
    history: { categories: string[]; effective_from: string; created_at: string }[];
  } | null;
  /** Documents the company keeps in the card (decision of 12.11.2026). */
  card_documents?: CardDocument[];
  /** Who gets copies of the documents at the end of the management; null — nobody. */
  documents_recipient?: "person" | "company" | null;
  /** The documents of the card the owner already has a copy of. */
  documents_with_owner?: string[];
  global_documents?: {
    access: "ownership" | "management" | "grant" | null;
    documents: GlobalDocument[];
    copies: {
      document_id: string;
      title: string;
      version_id: string;
      number: number;
      valid_until: string | null;
      owner_decision: "accepted" | "kept_private" | null;
    }[];
  };
  transfer_reversals?: TransferReversal[];
  sold_to_profile?: boolean;
  /** The request to the buyer to confirm the ownership after a sale (decision of 09.12.2026). */
  sale_offer?: {
    state: "open" | "accepted" | "declined" | "withdrawn";
    created_at: string;
    answered_at: string | null;
    answer_comment: string;
    client_id: string;
    linked: boolean;
  } | null;
};

export type VehicleRestriction = {
  id: string;
  reason: string;
  custom_reason: { id: string; name: string } | null;
  comment: string;
  starts_at: string;
  ends_at: string | null;
  forbid_rental_issue: boolean;
  forbid_moves: boolean;
  forbidden_contexts: string[];
  lifted_at: string | null;
  lift_comment: string;
  state: "planned" | "active" | "ended" | "lifted";
  version: number;
};

export type VehiclePeriod = {
  relation: string;
  started_at: string;
  ended_at: string | null;
  start_basis: string;
  start_reason: string;
  end_basis: string;
  end_reason: string;
};

export type GlobalDocumentVersion = {
  id: string;
  number: number;
  details: string;
  /** Who issued the document. */
  issued_by?: string;
  issued_on: string | null;
  valid_until: string | null;
  has_file: boolean;
  source: "owner" | "company_copy";
  added_at: string;
};

export type GlobalDocument = {
  id: string;
  doc_type: string;
  title: string;
  /** The name the owner gave (decision of 12.11.2026); older documents show their type. */
  name: string;
  archived: boolean;
  current: GlobalDocumentVersion | null;
  versions: GlobalDocumentVersion[];
};

export type SaleOffer = {
  id: string;
  state: "open" | "accepted" | "declined" | "withdrawn";
  created_at: string;
  company: { public_id: string; display_name: string };
  vehicle_id: string;
  name: string;
  plate: string;
  vin: string;
};

export type TransferReversal = {
  id: string;
  state: "open" | "accepted" | "rejected";
  reason: string;
  created_at: string;
  answered_at: string | null;
  answer_comment: string;
  company: { public_id: string; display_name: string };
  vehicle_id: string;
};

/** What the owner sees of one company managing the vehicle (§ 8.3.6, § 8.3.15). */
export type OwnerDisclosure = {
  company: { public_id: string; display_name: string };
  /** The card of the vehicle in that company: copies of documents are passed to it. */
  card_id: string;
  confirmed: boolean;
  offered: string[];
  categories: {
    category: string;
    passed: boolean;
    until?: string | null;
    records?: Record<string, unknown>[];
    totals?: Record<string, string>[];
  }[];
};

export type GarageVehicleDetail = {
  vehicle_id: string;
  name: string;
  make: string;
  model: string;
  plate: string;
  year: number | null;
  vin: string;
  since: string;
  basis: string;
  managers: OwnerDisclosure[];
  documents: GlobalDocument[];
  copies: {
    title: string;
    version_id: string;
    number: number;
    valid_until: string | null;
    company: string;
    card_id: string;
    decision: string | null;
  }[];
  seller_history: {
    company: string;
    works: { at: string; work: string; odometer: string | null; materials: { item: string; quantity: string; unit: string }[] }[];
    rules: { name: string; system_work: string | null; interval_distance: number | null; interval_days: number | null }[];
  } | null;
  reversals: TransferReversal[];
};

/** What a company sees of a conflict of identifiers: the fact and the number (§ 8.6.1). */
export type IdentifierConflictMark = {
  id: string;
  number: number;
  kind: string;
  value: string;
  open: boolean;
  review: string;
  detected_at: string;
  closed_at: string | null;
  left_at: string | null;
  decided_at: string | null;
  own_cards: { id: string; name: string }[];
};

export type ShownValue = { value: unknown; display: string };

/** The card's own value of a characteristic with the mark of the discrepancy (§ 8.2.1). */
export type WorkingValue = ShownValue & {
  /** «previous» — the value the card showed before the owner changed it (В-12.2). */
  origin: "proposal" | "link" | "card" | "previous";
  proposal_id: string | null;
  global: ShownValue;
  since: string;
  /** В-12.2: the owner changed the value after this one. */
  owner_newer?: boolean;
};

export type CharacteristicProposal = {
  id: string;
  field: string;
  current: ShownValue;
  proposed: ShownValue;
  reason: string;
  state: "open" | "accepted" | "rejected";
  created_at: string;
  decided_at: string | null;
  decision_reason: string;
};

/** Identification data and characteristics of § 8.1.8–8.1.12; all optional. */
export type VehicleCharacteristics = {
  transport_class: string;
  vehicle_type: string;
  make: string | null;
  make_name: string;
  model: string | null;
  model_name: string;
  year: number | null;
  vin: string;
  body_number: string;
  chassis_number: string;
  frame_number: string;
  engine_number: string;
  plate: string;
  plate_country: string;
  /** A country typed by hand when it is not in the list. */
  plate_country_other?: string;
  plate_region?: string;
  color: string;
  body_type: string;
  fuel_type: string;
  transmission: string;
  drive: string;
  /** Cubic centimetres. */
  engine_volume_cc: number | null;
  power_hp: number | null;
  seats: number | null;
  doors: number | null;
  /** The rest of § 8.1.12 (block 12, part Б). */
  manufacturer?: string;
  manufacture_country?: string;
  modification?: string;
  tank_volume_l?: string | null;
  battery_kwh?: string | null;
  range_km?: number | null;
  gears?: number | null;
  curb_weight_kg?: number | null;
  gross_weight_kg?: number | null;
  payload_kg?: number | null;
  cargo_volume_m3?: string | null;
  /** Of a registration paper (customer's decision of 23.11.2026). */
  power_kw?: string | null;
  vehicle_category?: string;
  eco_class?: string;
  type_approval?: string;
  special_marks?: string;
  inventory_number?: string;
  barcode?: string;
  /** Identifiers that coincide with another vehicle: a reason to check (§ 8.6.3). */
  identifier_matches: ("vin" | "plate" | "body_number" | "chassis_number" | "frame_number")[];
};

export type VehicleOptions = {
  transport_classes: { code: string; available: boolean }[];
  vehicle_types: string[];
  catalog_types: string[];
  body_types: string[];
  body_types_by_type: Record<string, string[]>;
  fuel_types: string[];
  transmissions: string[];
  drives: string[];
  /** Whether a paper of a vehicle can be read into the card of a new one. */
  paper_recognition?: boolean;
};

export type CatalogMake = {
  code: string;
  name: string;
  name_cyrillic: string;
  popular: boolean;
  country: string;
};

export type CatalogModel = {
  code: string;
  name: string;
  name_cyrillic: string;
  year_from: number | null;
  year_to: number | null;
};

/** A messenger may be bound to a phone; without it the phone is called or texted. */
export type Messenger =
  | ""
  | "whatsapp"
  | "telegram"
  | "line"
  | "wechat"
  | "viber"
  | "signal"
  | "kakaotalk"
  | "zalo"
  | "facebook_messenger"
  | "other";

export type ClientContact = { kind: "phone" | "email" | "messenger"; value: string; messenger?: Messenger };

/** Another card of the same list a card matches (customer's remark of 25.11.2026). */
export type CardDuplicate = { id: string; name: string; kind: "person" | "company"; matched: string[] };

export type Client = {
  /** With whom and by what the card matches; given by the card itself, not by the list. */
  duplicates?: CardDuplicate[];
  id: string;
  version: number;
  kind: "person" | "company";
  first_name: string;
  last_name: string;
  middle_name: string;
  birth_date: string | null;
  company_name: string;
  address: string;
  comment: string;
  external_id: string;
  possible_duplicate: boolean;
  contacts: ClientContact[];
  name: string;
  state: "active" | "archived" | "merged";
  provisional: boolean;
  merged_into: string | null;
  blacklisted: boolean;
} & ExtendedCard;

/** § 6.2.12–6.2.13: the extended data of a card of a client or a counterparty. */
export type IdDocument = {
  type: "passport" | "national_id" | "other";
  number: string;
  country: string;
  issued_on: string | null;
  expires_on: string | null;
  issued_by?: string;
};
export type DriverLicense = {
  number: string;
  country: string;
  issued_on: string | null;
  expires_on: string | null;
  /** Who issued it (customer's remark of 25.11.2026); absent in licences entered before. */
  issued_by?: string;
  categories: string[];
};
export type OtherDocument = {
  title: string;
  number: string;
  issued_on: string | null;
  expires_on: string | null;
  issued_by?: string;
  note: string;
};
/** A photo of a document the card was filled from (customer's decision of 28.11.2026). */
export type CardPaper = { file_id: string; kind: string; added_at: string };
export type ExtendedCard = {
  papers?: CardPaper[];
  id_document: IdDocument | null;
  driver_license: DriverLicense | null;
  driving_since: string | null;
  other_documents: OtherDocument[];
  registration_address: string;
  residence_address: string;
  country: string;
  legal_form: string;
  registration_number: string;
  tax_number: string;
  legal_address: string;
  actual_address: string;
  director_name: string;
  contact_person: string;
  bank_details: string;
  signatory_name: string;
  signatory_basis: string;
};

export type ClientRestriction = {
  id: string;
  kind: "blacklist";
  client_id: string;
  reason: string;
  added_at: string;
  added_by: string;
  lifted_at: string | null;
  lifted_by: string | null;
  lifted_reason: string;
};

export type CardBrief = { id: string; name: string; kind: "person" | "company"; state: string };

/** The comparison of two cards before a merge (§ 6.5.1–6.5.4). */
export type MergeComparison = {
  card_type: "client" | "counterparty" | "investor";
  primary: CardBrief;
  duplicate: CardBrief;
  fields: { key: string; primary: unknown; duplicate: unknown; same: boolean; choices: string[] }[];
  profiles: {
    primary: { public_id: string; name: string } | null;
    duplicate: { public_id: string; name: string } | null;
  };
  restrictions: { primary: { id: string; reason: string }[]; duplicate: { id: string; reason: string }[] };
  obstacles: string[];
};

export type CardMerge = {
  id: string;
  card_type: "client" | "counterparty" | "investor";
  state: "merged" | "split";
  primary: CardBrief;
  duplicate: CardBrief;
  reason: string;
  chosen: Record<string, string>;
  link_moved: boolean;
  merged_at: string;
  split_at: string | null;
  split_reason: string;
  assignments: { record: string; card: string }[];
  revoked: { link: string; target: string }[];
};

export type SplitRecord = { kind: string; id: string; label: string; at: string; key: string };

/** The history in the card of a client (§ 6.1.14, § 8.1.2). */
export type ClientHistory = {
  cards: string[];
  orders: {
    id: string;
    number: number;
    state: string;
    client_id: string;
    created_at: string;
    closed_at: string | null;
    operations: { type: string; id: string; state: string }[];
    amounts: Record<string, { charged: string; paid: string; balance: string }>;
    vehicles: string[];
  }[];
  vehicles: { id: string; name: string; sources: string[] }[];
  interactions: {
    type: string;
    id: string;
    state: string;
    order_id: string;
    order_number: number;
    order_state: string;
    at: string;
    vehicles: string[];
  }[];
  payments: {
    id: string;
    number: number;
    kind: string;
    direction: "in" | "out";
    state: string;
    amount: string;
    currency: string;
    client_id: string;
    created_at: string;
    orders: { id: string; number: number }[];
  }[];
  charges: {
    id: string;
    order_id: string;
    order_number: number;
    source_type: string;
    amount: string;
    currency: string;
    created_at: string;
  }[];
};

export type RentalSummary = {
  id: string;
  /** The number in the register of the rentals and the bookings of the company. */
  number: number | null;
  order_id: string;
  vehicle_card_id: string;
  client_id: string | null;
  state: string;
  issue_location_id: string | null;
  return_location_id: string | null;
  actual_start: string | null;
  actual_end: string | null;
  planned_end?: string | null;
  deposit?: DepositInfo;
  booking?: Booking | null;
  issue_exception?: IssueException | null;
};

/** A requirement of the issue left unmet by a strict policy (§ 14.3.7). */
export type IssueRequirement = { code: "payment" | "debt" | "documents"; amounts?: Record<string, string> };

/** Permitted in advance, or recorded after the transfer and waiting for a decision (§ 14.3.7). */
export type IssueException = {
  mode: "advance" | "after_fact";
  state: "granted" | "applied" | "pending" | "confirmed" | "rejected";
  requirements: IssueRequirement["code"][];
  reason: string;
  decision_reason: string;
  decided_at: string | null;
  created_at: string;
  version: number;
};

/** A booking (§ 14.1): own number; a rental in state «booked» until the issue. */
export type Booking = {
  number: number;
  /** Created as a rental waiting for its issue, not as a booking (decision of 15.11.2026). */
  direct: boolean;
  planned_start: string;
  contact: string;
  comment: string;
  auto_cancel_at: string | null;
  auto_cancel_rule: { enabled?: boolean; after_minutes?: number | null; source?: string } | null;
  cancelled_at: string | null;
  cancel_reason: string;
  deposit_override: { required: boolean; amount: string | null; reason: string } | null;
  delay_conflict: { rental: string; planned_end: string | null; overdue: boolean } | null;
  /** § 8.8.7: the booking overlaps a restriction forbidding the issue. */
  restriction_conflict?: { restriction: string; reason: string; starts_at: string; ends_at: string | null } | null;
  vehicle_location_id: string | null;
  client_missing: boolean;
  /** § 14.8.1: a new booking made instead of a cancelled one refers to it. */
  previous_booking: string | null;
};

export type BookingConflict = {
  kind: "booking" | "rental" | "service" | "delivery";
  id: string;
  number?: number;
  state?: string;
  /** Shown, not blocking: a delivery of the vehicle (§ 14.6.3). */
  warning?: boolean;
};

/** The deposit of a rental in its currency (§ 14.7.3). */
export type DepositInfo = {
  currency: string;
  required: string;
  received: string;
  held: string;
  claimed: string;
  offset: string;
  refunded: string;
  to_balance: string;
  missing: string;
  conflict: boolean;
  waived: boolean;
  hold_days: number | null;
  release_at: string | null;
  /** What is left of the deposit that came in another currency: paid back there without a rate. */
  received_in: { currency: string; amount: string; money: string }[];
  entries: {
    id: string;
    kind: "received" | "to_balance" | "hold" | "release" | "offset" | "refund" | "waiver";
    amount: string;
    money_amount: string | null;
    money_currency: string | null;
    order_id: string | null;
    reason: string;
    automatic: boolean;
    created_at: string;
  }[];
};

export type Calculation = {
  kind: "current" | "actual" | "preliminary";
  end?: string;
  unit?: string | null;
  billable_minutes: number;
  free_minutes?: number;
  units: number;
  rate: string | null;
  base_amount: string;
  currency: string;
};

/** Free time entered by hand (§ 13.3.2): by its end or by a number of tariff units. */
export type FreeInterval = { id: string; start: string; end: string; units: number | null; comment: string; version: number };

/** Mileage of the rental against its included limit (§ 13.4.1–13.4.4). */
export type Mileage = {
  mode: "unlimited" | "included";
  unit: string;
  distance: string | null;
  included?: string | null;
  overage?: string;
  amount?: string;
  currency?: string;
};

/** A manual charge of the rental (§ 13.5.1), cancelled with a reason. */
export type ManualCharge = {
  id: string;
  kind: "fuel" | "early_return" | "overdue" | "other";
  amount: string;
  currency: string;
  reason: string;
  created_at: string;
  cancelled_at: string | null;
  cancel_reason: string;
};

export type InspectionView = {
  id: string;
  state: "draft" | "planned" | "in_progress" | "saved" | "invalid";
  check_status: string;
  odometer: string | null;
  fuel: string | null;
};

export type Rental = RentalSummary & {
  order_number: number;
  tariff_id: string | null;
  issue_place_kind: "location" | "other" | "";
  issue_place_note: string;
  issue_place_address: string;
  issue_place_lat: string | null;
  issue_place_lng: string | null;
  calc_timezone: string;
  planned_end: string | null;
  planned_return_location_id: string | null;
  return_location_id: string | null;
  return_place_kind: "location" | "other" | null;
  return_place_note: string;
  overdue: boolean;
  inspections: {
    issue: InspectionView | null;
    return: InspectionView | null;
    fuel_differs: boolean | null;
    // § 10.3.3: kinds whose required check was not done and has no recorded reason.
    check_conflicts: ("issue" | "return")[];
    missing_reasons: { kind: "issue" | "return"; reason: string; created_by_user_id: string; created_at: string }[];
  };
  formalization: { completed_at: string | null; missing: string[] };
  /** The terms of the tariff fixed at the booking or the issue (§ 13.6.1). */
  tariff_snapshot: TariffSnapshot | null;
  calculation: Calculation | null;
  free_intervals?: FreeInterval[];
  mileage?: Mileage | null;
  manual_charges?: ManualCharge[];
  services?: ServiceLine[];
  services_not_allowed?: string[];
  reopened_at?: string | null;
  version: number;
};

/** An additional service of the rental catalog (§ 13.4.5–13.4.7): once, by quantity or by time. */
export type ExtraService = {
  id: string;
  name: string;
  pricing: "once" | "quantity" | "time";
  unit: "minute" | "hour" | "day" | "month" | null;
  price: string;
  currency: string;
  all_locations: boolean;
  locations: string[];
  vehicles: string[];
  tariffs: string[];
  /** With equipment handed out from the warehouse (§ 13.4.7); fixed at creation. */
  with_equipment: boolean;
  /** Ids of the attached warehouse units; `equipment` describes them. */
  assets: string[];
  equipment: EquipmentUnit[];
  state: "active" | "archived";
  version: number;
};

/** A warehouse unit (an asset with its AST ID) used as equipment of a service (§ 13.4.7). */
export type EquipmentUnit = {
  id: string;
  public_id: string;
  item_name: string;
  serial_number: string;
  location_id: string;
  location_name: string;
  state: string;
};

/** A unit offered for a standalone service in a location for a period. */
export type EquipmentChoice = EquipmentUnit & {
  available: boolean;
  reason: "other_location" | "not_in_stock" | "reserved" | "occupied" | null;
};

export type ServiceChoice = Pick<
  ExtraService,
  "id" | "name" | "pricing" | "unit" | "price" | "currency" | "with_equipment"
>;

/** A service in an order: linked to a rental or standalone (§ 13.4.5, § 13.4.9, § 13.4.11). */
export type ServiceLine = {
  id: string;
  /** The number in the register of the ordered services of the company. */
  number: number | null;
  order_id: string;
  service_id: string;
  name: string;
  pricing: ExtraService["pricing"];
  unit: ExtraService["unit"];
  price: string;
  currency: string;
  quantity: number | null;
  rental_id: string | null;
  origin_rental_id: string | null;
  location_id: string | null;
  /** The unit of a service with equipment: booked, handed out or returned by this line. */
  equipment: EquipmentUnit | null;
  /** Where the equipment was actually returned (§ 13.4.13). */
  return_location_id: string | null;
  time_zone: string;
  period: { start: string; end: string | null; kind: string } | null;
  state: "planned" | "started" | "completed" | "cancelled";
  actual_start: string | null;
  actual_end: string | null;
  unlinked_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string;
  calculation: {
    kind: string;
    amount: string;
    currency: string;
    units: number | null;
    billable_minutes: number | null;
    free_minutes: number | null;
  } | null;
  free_intervals: { id: string; start: string; end: string; units: number | null; comment: string }[];
  finished: boolean;
  version: number;
};

export type Warning = {
  code: string;
  amounts?: Record<string, string>;
  documents?: { template?: string; kind_code?: string | null; kind_name?: string | null }[];
  findings?: string[];
};

export type OrderAmounts = { charged: string; paid: string; to_pay: string; overpaid: string };

export type Order = {
  id: string;
  number: number;
  client_id: string | null;
  is_internal: boolean;
  state: "preliminary" | "open" | "ready_to_close" | "closed" | "cancelled" | "terminated";
  responsible_employment_id: string | null;
  created_at: string;
  closed_at: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string;
  version: number;
  operations: { type: string; id: string; state: string; finished: boolean }[];
  closing_conditions: { operation: string; id: string; condition: string }[];
  amounts: Record<string, OrderAmounts>;
  estimated: Record<string, string>; // an order without a client: not charged yet (Р25)
  payment_due_on?: string | null; // § 12.2.6: the term of payment of the debt
  overdue?: boolean;
};

/** A rental offered in a preliminary order: it holds nothing until the order is formed (З2). */
export type RentalProposal = {
  id: string;
  vehicle_card_id: string;
  tariff_id: string | null;
  tariff_name: string | null;
  issue_location_id: string | null;
  planned_return_location_id: string | null;
  calc_timezone: string;
  planned_start: string | null;
  planned_end: string | null;
  estimate: { amount: string; currency: string } | null;
  conflicts: BookingConflict[];
  version: number;
};

export type Payment = {
  id: string;
  number: number;
  cash_account_id: string;
  client_id: string | null;
  amount: string;
  currency: string;
  state: string;
  method: string;
  /** «deposit» — a deposit paid back to the client (§ 14.7.3). */
  kind: "payment" | "opening" | "manual" | "transfer" | "supplier" | "refund" | "deposit" | "reversal";
  direction: "in" | "out";
  counterparty_id: string | null;
  /** The client was corrected after the payment (§ 17.2.12); `client_id` is the current one. */
  client_changed: boolean;
  /** A reversal names the record it cancels; a reversed record names its reversal (§ 23.2.7). */
  reverses_id: string | null;
  reversed_by_id: string | null;
  reason: string;
  /** A refund in another currency: what left the client's funds (§ 17.2.17). */
  funds_amount: string | null;
  funds_currency: string | null;
  applied_rate: string | null;
  supplier_links: { purchase_id: string | null; receipt_id: string | null; amount: string; state: string }[];
  /** Split of an expense between vehicles and orders (§ 17.3.3). */
  shares: { vehicle_id: string | null; order_id: string | null; amount: string }[];
  article_id: string | null;
  location_id: string | null;
  context_id: string | null;
  vehicle_id: string | null;
  note: string;
  posted_at: string | null;
  allocations: {
    id: string;
    order_id: string;
    amount: string;
    purpose: string;
    state: string;
    /** In the order's currency when it differs from the payment's (§ 17.1.4). */
    settled_amount: string | null;
    settled_currency: string | null;
    applied_rate: string | null;
  }[];
  /** The other side of a transfer between own accounts (§ 17.1.6). */
  transfer: {
    id: string;
    other_account_id: string;
    other_amount: string;
    other_currency: string;
    applied_rate: string;
    suggested_rate: string | null;
    rate_manual: boolean;
  } | null;
};

/** Balances of accounts valued in the main currency by the current rates (§ 17.1.2). */
export type AccountsTotal = {
  amount: string;
  currency: string;
  missing: string[];
  rates_at: string | null;
  stale: boolean;
};

export type VehicleMove = {
  id: string;
  order_id: string;
  from_location_id: string;
  to_location_id: string;
  driver: { employment_id: string; name: string };
  actual_start: string;
  actual_end: string;
  note: string;
};

/** Item of the warehouse catalog (§ 11.1.11–11.1.16). */
export type WarehouseItem = {
  id: string;
  version: number;
  name: string;
  unit: "piece" | "liter" | "kilogram" | "meter";
  accounting: "individual" | "batch";
  manufacturer: string | null;
  manufacturer_other: string;
  manufacturer_name: string;
  side: string;
  longitudinal: string;
  vertical: string;
  placement: string;
  originality: string;
  condition: string;
  article: string;
  category: string;
  part_category: string | null;
  part_subcategory: string | null;
  model_characteristic: string;
  /** The country of manufacture, ISO 3166-1 alpha-2. */
  country: string;
  country_other: string;
  photo: string | null;
  photo_url: string;
  comment: string;
  external_id: string;
  possible_duplicate: boolean;
  import_operation: string | null;
  state: "active" | "archived";
  applicability: { type: string; make: string; model: string | null; make_name: string; model_name: string }[];
  packagings: { id: string; name: string; quantity: string; state: string }[];
  barcodes: { id: string; code: string; packaging_id: string | null }[];
  extra_attributes: Record<string, string[]>;
};

/** A system attribute of parts added by the platform administrator (§ 11.1.13). */
export type PartAttribute = {
  id: string;
  code: string;
  name: { ru: string; en: string; th: string };
  multiple: boolean;
  state: "active" | "archived";
  values: { code: string; name: { ru: string; en: string; th: string } }[];
};

export type WarehouseOptions = {
  units: { code: string; accounting: string }[];
  attributes: Record<
    "side" | "longitudinal" | "vertical" | "placement" | "originality" | "condition",
    string[]
  >;
  extra_attributes: PartAttribute[];
  /** Whether a document of a supplier can be read into a receipt (a service is connected). */
  invoice_recognition?: boolean;
};

/** The warehouse of a location — the only place stock is kept (decision of 25.10.2026). */
export type Storage = {
  context_id: string;
  type: ContextType;
  state: string;
  location_id: string;
  location_name: string;
  location_deactivated: boolean;
};

/** A row of an import check (§ 22.2.2–22.2.3). */
export type ImportRow = {
  code: string;
  number: number;
  values: Record<string, string>;
  errors: { field: string; code: string }[];
  matches: { id: string; name: string; by: string }[];
  action: "create" | "skip" | "link" | "create_duplicate" | "create_packaging" | "error";
  target: string | null;
  /** Values the module derived; for initial stock a packaging that does not exist yet. */
  extra?: {
    item_name?: string;
    packaging_missing?: { quantity: string; name: string; unit: string };
  };
  /** The group of rows loaded only together: the code of a new lot in the file (§ 22.2.2). */
  group?: string | null;
  result: "created" | "linked" | "skipped" | "conflict" | null;
  /** The ID points to one record, other identifiers to another (§ 22.2.3). */
  conflict?: boolean;
  /** The new packaging was confirmed; a row with matches still needs its own choice (§ 22.4.2). */
  packaging_confirmed?: boolean;
  record_id: string | null;
};

export type ImportKind = "items" | "vehicles" | "clients" | "counterparties" | "stock";

/** What the columns of a table of another system mean (§ 25.9.4). */
export type ImportMapping = {
  /** Column → field; an empty string — the column is not loaded. */
  columns: Record<string, string>;
  /** Field → its value where a row has none. */
  defaults: Record<string, string>;
  /** Field → a value of the table → the code; an empty string — left empty. */
  values: Record<string, Record<string, string>>;
  date_order: "dmy" | "mdy";
  own_lots: boolean;
};

export type ImportTable = {
  template: false;
  kind: ImportKind;
  sheets: string[];
  sheet: string;
  header_row: number;
  rows_count: number;
  columns: {
    key: string;
    title: string;
    letter: string;
    source: "" | "saved" | "words" | "model";
    samples: string[];
    values: string[];
    more_values: number;
    dates: "" | "dmy" | "mdy" | "unclear";
  }[];
  targets: string[];
  required: string[];
  defaults: string[];
  choices: Record<string, { codes: string[]; known: Record<string, string>; names: Record<string, string> }>;
  mapping: ImportMapping;
  saved: boolean;
  refusal: string;
};

export type ImportOperation = {
  id: string;
  version: number;
  kind: ImportKind;
  state: "checked" | "posted" | "cancelled";
  file_name: string;
  /** How a table of another system was read; `null` — the file is our template. */
  read_as: { sheet: string; titles: Record<string, string>; columns: Record<string, string> } | null;
  created_at: string;
  posted_at: string | null;
  cancelled_at: string | null;
  loaded_count: number;
  skipped_count: number;
  rows_count: number;
  warnings: {
    code: string;
    column?: string;
    import?: string;
    loaded?: number;
    skipped?: number;
    number?: number;
    row?: string;
    rows?: number;
  }[];
  uploads: { file_name: string; at: string }[];
  files_kept_until: string;
  files_removed: boolean;
  rows?: ImportRow[];
};

/** A counterparty — a supplier of the company (§ 6.1.4), a list apart from clients. */
export type Counterparty = {
  id: string;
  version: number;
  name: string;
  kind: "person" | "company";
  first_name: string;
  last_name: string;
  middle_name: string;
  company_name: string;
  birth_date: string | null;
  comment: string;
  registration: string;
  address: string;
  category: string;
  external_id: string;
  possible_duplicate: boolean;
  /** With whom and by what the card matches; given by the card itself, not by the list. */
  duplicates?: CardDuplicate[];
  state: "active" | "archived" | "merged";
  provisional: boolean;
  merged_into: string | null;
  contacts: ClientContact[];
} & ExtendedCard;

export type ItemBrief = {
  id: string;
  name: string;
  unit: WarehouseItem["unit"];
  accounting: "individual" | "batch";
  article: string;
};

/** A receipt to the warehouse of a location (§ 11.2.7). */
export type Receipt = {
  id: string;
  number: number;
  version: number;
  state: "draft" | "posted";
  source: "purchase" | "initial";
  context: { id: string; location_id: string; location_name: string };
  supplier: { id: string; name: string } | null;
  purchase: { id: string; number: number } | null;
  document_id: string | null;
  currency: string;
  /** A receipt in another currency: the main currency of the purchase, the rate written into
   * the receipt and the total by it. */
  cost_currency?: string | null;
  cost_rate?: string | null;
  total_cost_main?: string | null;
  comment: string;
  document_number: string;
  received_at: string;
  created_at: string;
  posted_at: string | null;
  total_cost: string;
  cost_incomplete: boolean;
  lines: ReceiptLine[];
};

export type ReceiptLine = {
  id: string;
  item: ItemBrief;
  quantity: string;
  packaging_id: string | null;
  packaging_quantity: string | null;
  packs: number | null;
  expected_quantity: string | null;
  discrepancy: string | null;
  unit_cost: string | null;
  sale_price: string | null;
  total_cost: string | null;
  tags: string[];
  serial_numbers: string[];
  lot: { id: string; public_id: string } | null;
  new_lot: boolean;
  lot_external_number: string;
  lot_production_date: string | null;
  lot_expiry_date: string | null;
  purchase_line_id: string | null;
  assets: string[];
  posted_quantity: string;
  returned_quantity: string;
  returnable_quantity: string;
  lot_id: string | null;
  asset_refs: { id: string; public_id: string; state: string }[];
  corrections: {
    quantity_before: string;
    quantity_after: string;
    unit_cost_before: string | null;
    unit_cost_after: string | null;
    reason: string;
    created_at: string;
  }[];
};

/** A purchase received in one or several receipts (§ 11.2.11). */
export type Purchase = {
  id: string;
  number: number;
  version: number;
  state: "open" | "completed";
  supplier: { id: string; name: string } | null;
  currency: string;
  comment: string;
  created_at: string;
  lines: {
    id: string;
    item: ItemBrief;
    ordered_quantity: string;
    received_quantity: string;
    cancelled_quantity: string;
    expected_quantity: string;
    unit_cost: string | null;
  }[];
  receipts: { id: string; number: number; state: Receipt["state"] }[];
};

/** A row of the stock: an item with its quantity by warehouse and joint tags (§ 11.1.10). */
export type StockRow = {
  item: ItemBrief & {
    manufacturer_name: string;
    country: string;
    country_other: string;
    part_category: string | null;
    part_subcategory: string | null;
    originality: string;
    condition: string;
    model_characteristic: string;
    comment: string;
  };
  /** How many units or lots lie on the warehouses, and the identifier of the only one. */
  units: number;
  unit_id: string | null;
  /** The lowest and the highest purchase cost of what is left, in the currency of the company. */
  cost_min: string | null;
  cost_max: string | null;
  cost_unknown: boolean;
  currency: string;
  /** The sale price of the item, and the own prices of its units. */
  price: string | null;
  price_currency: string;
  unit_price_min: string | null;
  unit_price_max: string | null;
  quantity: string;
  tags: string[];
  below_minimum: boolean;
  /** `unit_id` — the identifier of the only unit or lot of the warehouse. */
  places: { context_id: string; location_name: string; quantity: string; unit_id?: string | null; tags: string[]; minimum: string | null }[];
};

/** The expanded stock of an item: assets or lots per warehouse (§ 11.1.10, § 11.2.13). */
export type ItemStock = {
  item_id: string;
  places: {
    context_id: string;
    location_name: string;
    quantity: string;
    assets: {
      id: string;
      public_id: string;
      serial_number: string;
      tags: string[];
      purchase_cost: string | null;
      currency: string;
      receipt_number: number | null;
      received_at: string;
    }[];
    lots: {
      id: string;
      public_id: string;
      external_number: string;
      production_date: string | null;
      expiry_date: string | null;
      expired: boolean;
      tags: string[];
      quantity: string;
      currency: string;
      stock: { packaging_id: string | null; packaging_quantity: string | null; packs: number | null; quantity: string }[];
      opened_packages: { id: string; packaging_quantity: string; remaining: string; opened_at: string }[];
      parent: string | null;
      layers: {
        receipt_number: number | null;
        received_at: string;
        received_quantity: string;
        remaining: string;
        unit_cost: string | null;
      }[];
    }[];
  }[];
};

export type LotChoice = {
  id: string;
  public_id: string;
  external_number: string;
  production_date: string | null;
  expiry_date: string | null;
  matches: boolean;
};

export type SupplierArticle = {
  id: string;
  supplier: { id: string; name: string };
  article: string;
  supplier_name: string;
};

export type WriteOffReason = { id: string; code: string; name: string; state: "active" | "archived" };

/** An operation with the stock (§ 11.3–11.6). */
export type StockOperation = {
  id: string;
  number: number;
  version: number;
  kind: "issue" | "consume" | "move" | "write_off" | "repack" | "sale" | "supplier_return";
  state: "done" | "in_transit" | "discrepancy" | "received" | "cancelled";
  context: { id: string; location_name: string };
  target_context: { id: string; location_name: string } | null;
  vehicle: { id: string; name: string } | null;
  reason: WriteOffReason | null;
  parent_id: string | null;
  parent_number: number | null;
  receipt: { id: string; number: number } | null;
  children: { id: string; number: number; kind: StockOperation["kind"] }[];
  photos: string[];
  currency: string;
  comment: string;
  created_at: string;
  received_at: string | null;
  lines: {
    id: string;
    item: ItemBrief;
    asset: { id: string; public_id: string } | null;
    lot: { id: string; public_id: string } | null;
    packaging_quantity: string | null;
    opened_package_id: string | null;
    output: boolean;
    quantity: string;
    returned_quantity: string;
    consumed_quantity: string;
    outstanding: string;
    received_quantity: string;
    settled_quantity: string;
    shortage: string;
    target_lot: string | null;
    expired_confirmed: boolean;
    cost: string | null;
    cost_known: boolean;
    cancelled_quantity: string;
    correctable: string;
    corrections: { quantity_before: string; quantity_after: string; reason: string; user_id: string; created_at: string }[];
  }[];
};

/** What can be taken from a warehouse: units or lots with their forms (§ 11.3.1). */
export type Sources = {
  assets: { id: string; public_id: string; serial_number: string; tags: string[] }[];
  lots: {
    id: string;
    public_id: string;
    external_number: string;
    expiry_date: string | null;
    expired: boolean;
    forms: { packaging_id: string | null; packaging_quantity: string | null; quantity: string }[];
    opened_packages: { id: string; packaging_quantity: string; remaining: string; opened_at: string; label: string }[];
  }[];
};

/** An inventory of chosen items of one warehouse (§ 11.6). */
export type Inventory = {
  id: string;
  number: number;
  version: number;
  state: "draft" | "submitted" | "confirmed" | "rejected";
  context: { id: string; location_name: string };
  comment: string;
  created_at: string;
  created_by: string;
  counted_by: string[];
  submitted_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
  decision_reason: string;
  lines: {
    id: string;
    kind: "asset" | "lot" | "found_unit" | "found_elsewhere" | "found_vehicle";
    item: ItemBrief | null;
    asset: string | null;
    lot: string | null;
    packaging_quantity: string | null;
    opened_package_id: string | null;
    book_quantity: string | null;
    counted_quantity: string | null;
    discrepancy: string | null;
    counted_at: string | null;
    description: string;
    identifiers: string;
    applied_delta: string | null;
    created_asset: string | null;
  }[];
};

export type PriceEntry = { packaging_id: string | null; amount: string; currency: string; updated_at: string };

/** Selling prices and minimums of an item (§ 11.7.4–11.7.8). */
export type ItemPrices = {
  mode: "item" | "lot";
  currency: string;
  item_prices: PriceEntry[];
  lots: { id: string; public_id: string; prices: PriceEntry[] }[];
  assets: { id: string; public_id: string; sale_price: string | null; currency: string | null }[];
  minimums: { context_id: string; location_name: string; quantity: string | null }[];
};

/** Service works (ТЗ гл. 16; decisions С-1…С-7). */
export type SystemWork = { code: string; names: Record<string, string> };

export type ServiceWork = {
  id: string;
  version: number;
  name: string;
  group_id: string | null;
  system_work: string | null;
  system_names: Record<string, string> | null;
  pricing: "fixed" | "hours";
  price: string | null;
  hours: string | null;
  rate: string | null;
  currency: string;
  state: "active" | "archived";
};

export type ServiceWorkGroup = { id: string; version: number; name: string };

/** A part or a material a work of a set usually takes, in the base unit of the item. */
export type ServiceSetItem = {
  item_id: string;
  name: string;
  unit: WarehouseItem["unit"];
  individual: boolean;
  quantity: string;
};

/** Works usually done together, with their parts (customer's decision of 25.12.2026). */
export type ServiceWorkSet = {
  id: string;
  version: number;
  name: string;
  state: "active" | "archived";
  lines: { work_id: string; name: string; work_state: "active" | "archived"; parts: ServiceSetItem[] }[];
};

/** A part of the set that a work of the operation was not given yet. */
export type ServiceSetPart = ServiceSetItem & { job_id: string };

/** What suits a model of vehicles (customer's decision of 25.12.2026): each line is a known kind
 * or a name of the company, says something in words and names the items of the warehouse. */
export type FitItem = ServiceSetItem & { active: boolean };
export type FitLine = { kind: string; name: string; note: string; items: FitItem[] };
export type ServiceFit = {
  id: string;
  version: number;
  state: "active" | "archived";
  vehicle_type: string;
  make: string;
  model: string;
  year_from: number | null;
  year_to: number | null;
  engine_volume_cc: number | null;
  lines: FitLine[];
};

/** The first of the works is the one the thing is for; with the others it is looked at too. */
export type FitKind = { code: string; system_works: string[] };

/** What a work of the operation was given and did not give back. */
export type FitUsed = FitItem & { job_id: string; system_work: string | null };

export type OperationFit = {
  vehicle: { vehicle_type: string; make: string; model: string; year: number | null; engine_volume_cc: number | null };
  kinds: FitKind[];
  fits: ServiceFit[];
  /** The items the warehouse marks with this model, those that are there. */
  marked: Omit<FitItem, "quantity">[];
  used: FitUsed[];
  /** Free now, by the warehouses whose stock the employee sees; null — sees none. */
  stock: Record<string, { context_id: string; location_id: string; location_name: string; free: string }[]> | null;
};

export type ServiceRate = { location_id: string | null; rate: string; currency: string };

export type ServicePost = {
  id: string;
  version: number;
  location_id: string;
  name: string;
  state: "active" | "archived";
};

/** An operation as the schedule of the posts tells it; without a time it has no place there. */
export type Appointment = {
  id: string;
  version: number;
  number: number;
  state: ServiceOperation["state"];
  is_internal: boolean;
  client_id: string | null;
  vehicle_card_id: string;
  vehicle_name: string | null;
  location_id: string;
  post_id: string | null;
  reason: string;
  planned_start: string | null;
  planned_end: string | null;
};

/** `start` and `end` — the time it takes its place: the plan, or what it really is (§ 16.2.4);
 * `until_now` — the plan has passed and the vehicle is still there: `end` is only the present
 * moment; `held_by` — the operation whose vehicle is still on the post when this one is to begin. */
export type PostRecord = Appointment & {
  start: string;
  end: string;
  until_now: boolean;
  held_by: { id: string; number: number } | null;
};

export type ServiceJob = {
  id: string;
  version: number;
  operation_id: string;
  work_id: string;
  name: string;
  /** The set the work was added by; none — it was added by itself. */
  set_name: string | null;
  system_work: string | null;
  pricing: "fixed" | "hours";
  hours: string | null;
  rate: string | null;
  rate_source: "work" | "location" | "company" | null;
  price: string | null;
  currency: string;
  executor_id: string | null;
  executor_name: string | null;
  contractor_id: string | null;
  contractor_name: string | null;
  contractor_cost: string | null;
  state: "planned" | "in_progress" | "done" | "cancelled" | "terminated";
  actual_start: string | null;
  actual_end: string | null;
  odometer: string | null;
  comment: string;
  /** A finished work opened for editing (§ 16.8.2); it stays done meanwhile. */
  editing_since?: string | null;
  /** Added to an order in work, it waits for the client's answer (§ 12.3.3). */
  awaiting_client?: boolean;
  end_reason: string;
  /** Of the done work, for the employees only; in the card of the operation and the history. */
  photos?: string[];
};

/** A work on the screen of a mechanic (customer's decision of 26.12.2026): without its price. */
export type MyWork = Pick<
  ServiceJob,
  "id" | "version" | "name" | "system_work" | "state" | "actual_start" | "actual_end" | "comment" | "end_reason"
> & {
  awaiting_client: boolean;
  parts: { id: string; item_name: string; label: string; unit: string; quantity: string; state: "planned" | "issued" | "removed" }[];
  photos: string[];
};

/** The works of one operation: the mechanic comes to a vehicle, not to a work. */
export type MyVehicle = Pick<
  ServiceOperation,
  | "id"
  | "version"
  | "number"
  | "state"
  | "reason"
  | "location_id"
  | "post_name"
  | "accepted_at"
  | "planned_start"
  | "planned_end"
  | "vehicle_card_id"
  | "waits"
> & {
  vehicle_name: string;
  plate: string;
  odometer_unit: string;
  odometer: { value: string; measured_at: string } | null;
  /** How many faults are known and not put right. */
  findings: number;
  may_work: boolean;
  jobs: MyWork[];
};

export type MyWorks = { mine: MyVehicle[]; free: MyVehicle[]; finished: MyVehicle[] };

/** Goods of the order of a service: a line of the order with its price. */
export type ServiceGoods = {
  id: string;
  name: string;
  unit: string;
  what: string;
  quantity: string;
  /** Empty for one who does not see the prices. */
  amount: string | null;
  currency: string;
  state: "reserved" | "sold";
  job_id: string | null;
  /** Linked to a done work: the goods are on the vehicle. */
  installed: boolean;
  taken_off_at: string | null;
};

/** A vehicle found at an intake to the service, with its client and earlier visits. */
export type IntakeRecord = {
  id: string;
  version: number;
  number: number;
  state: "planned" | "accepted" | "in_progress";
  reason: string;
  is_internal: boolean;
  location_id: string | null;
  post_id: string | null;
  planned_start: string | null;
};

export type IntakeVehicle = {
  id: string;
  name: string;
  plate: string;
  vin: string;
  relation: "own" | "managed" | "client";
  state: string;
  /** The location of the company the vehicle is kept in; a client one has none (§ 8.1.2). */
  location_id: string | null;
  in_warehouse: boolean;
  /** Found by the whole plate, VIN or ID, not by a part. */
  exact: boolean;
  client: { id: string; name: string; phone: string } | null;
  current: IntakeRecord[];
  visits: { id: string; number: number; at: string; reason: string; works: string[] }[];
  visits_count: number;
  /** Noticed before and not put right. */
  findings: Pick<ServiceFinding, "id" | "description" | "urgency">[];
};

/** What is wrong with a vehicle, noticed by an employee (customer's decision of 26.12.2026). */
export type ServiceFinding = {
  id: string;
  version: number;
  vehicle_card_id: string;
  vehicle_name: string;
  vehicle_relation: "own" | "managed" | "client";
  /** The issue into a rental is forbidden by hand (§ 8.8). */
  rental_forbidden: boolean;
  operation_id: string | null;
  operation_number: number | null;
  description: string;
  urgency: "now" | "soon" | "watch";
  state: "new" | "in_work" | "deferred" | "fixed" | "closed";
  photos: string[];
  /** The last work for it. */
  job: {
    id: string;
    name: string;
    state: ServiceJob["state"];
    operation_id: string;
    operation_number: number;
    end_reason: string;
    awaiting_client: boolean;
  } | null;
  comment: string;
  decided_at: string | null;
  recorded_by_name: string | null;
  created_at: string;
  /** Outside an operation: the services of the vehicle that are not over. */
  open_operations?: { id: string; number: number; state: string }[];
};

/** What the service of a vehicle waits for (customer's decision of 26.12.2026): a mark of an
 * employee, not a state. */
export type ServiceWait = { kind: "parts" | "client" | "contractor"; comment: string; since: string };

export type ServiceOperation = {
  id: string;
  version: number;
  number: number;
  state: "planned" | "accepted" | "in_progress" | "works_done" | "cancelled" | "terminated";
  order_id: string;
  order_number: number;
  order_state: string;
  is_internal: boolean;
  client_id: string | null;
  vehicle_card_id: string;
  vehicle_name: string | null;
  location_id: string | null;
  counterparty_id: string | null;
  counterparty_name: string | null;
  reason: string;
  planned_start: string | null;
  planned_end: string | null;
  post_id: string | null;
  post_name: string | null;
  /** The post is free though the operation is not finished: the vehicle is at a contractor. */
  post_released_at: string | null;
  accepted_at: string | null;
  finished_at: string | null;
  end_reason: string;
  created_at: string;
  jobs: ServiceJob[];
  /** A work added to the order in work waits for the client's answer (§ 12.3.3). */
  awaiting_client: boolean;
  /** The marks of the employees; none when the operation is over. */
  waits: ServiceWait[];
  materials: ServiceMaterial[];
  handovers: ServiceHandover[];
  installed_parts: PartInstallation[];
  installations: PartInstallation[];
  own_materials: ContractorMaterial[];
  /** The goods of the order, linked to a work or not; empty in a list of operations. */
  goods: ServiceGoods[];
  blockers?: string[];
  /** Only in the card of the operation. */
  set_parts?: ServiceSetPart[];
  findings?: ServiceFinding[];
  /** Only in a list: the findings nobody has decided on. */
  new_findings?: number;
  /** Without the right to see the prices they come empty, as the unknown ones do (§ 16.1.4). */
  prices_shown: boolean;
};

/** A period of a part installed on a vehicle (§ 11.4.3). */
export type PartInstallation = {
  id: string;
  version: number;
  asset: { id: string; public_id: string };
  item: { id: string; name: string };
  vehicle: { id: string; name: string };
  install_job_id: string;
  installed_at: string;
  installed_odometer: string | null;
  removal_job_id: string | null;
  removed_at: string | null;
  removed_odometer: string | null;
  replaced_by: string | null;
  disposition: "" | "warehouse" | "written_off";
  accepted_context_id: string | null;
  cost_mode: "" | "value" | "zero" | "unknown";
  valuation: string | null;
  cost: string | null;
  cost_known: boolean;
  currency: string;
  write_off_id: string | null;
  days: number;
  distance: string | null;
  comment: string;
  issued_from_context_id: string;
};

/** A material of an external service from its own stock (§ 16.5.3). */
export type ContractorMaterial = {
  id: string;
  version: number;
  job_id: string;
  name: string;
  quantity: string;
  unit: string;
  cost: string | null;
  currency: string;
  comment: string;
  removed_at: string | null;
  remove_reason: string;
};

/** A warehouse reserve for a definite operation (§ 11.7.1). */
export type StockReserve = {
  id: string;
  version: number;
  number: number;
  purpose: "manual" | "work";
  source_id: string | null;
  context: { id: string; location_name: string };
  item: { id: string; name: string; unit: string; accounting: string; article: string };
  asset: { id: string; public_id: string } | null;
  lot: { id: string; public_id: string } | null;
  packaging_quantity: string | null;
  opened_package_id: string | null;
  quantity: string;
  used_quantity: string;
  state: "active" | "used" | "released" | "expired";
  expires_at: string | null;
  comment: string;
  created_at: string;
  ended_at: string | null;
  end_reason: string;
};

/** Costs of materials consumed on a vehicle (§ 11.4.4, § 11.2.9). */
export type VehicleMaterialCosts = {
  lines: {
    line_id: string;
    operation_id: string;
    operation_number: number;
    at: string;
    location_name: string;
    item: { id: string; name: string; unit: string };
    what: string;
    consumed: string;
    cost: string | null;
    cost_known: boolean;
  }[];
  total: string | null;
  currency: string;
  incomplete: boolean;
};

/** A part issued from a warehouse to a work (§ 16.5.1). */
export type ServiceMaterial = {
  id: string;
  version: number;
  job_id: string;
  item_name: string;
  label: string;
  unit: string;
  quantity: string;
  returned: string;
  consumed: string;
  outstanding: string;
  price: string | null;
  price_per: string;
  amount: string | null;
  currency: string;
  state: "planned" | "issued" | "removed";
  reserve_id: string | null;
  reserve_state: string | null;
  context_id: string | null;
  individual: boolean;
  replaces_id: string | null;
  installation_id: string | null;
  cost: string | null;
  cost_known: boolean;
};

export type QueueJob = ServiceJob & { operation_number: number; location_id: string; vehicle_name: string | null };

/** The vehicle or a part handed over to an external contractor (§ 16.6.6). */
export type ServiceHandover = {
  id: string;
  version: number;
  kind: "vehicle" | "part";
  description: string;
  counterparty_id: string;
  counterparty_name: string | null;
  handed_at: string;
  returned_at: string | null;
};

/** A periodic maintenance rule of a vehicle with its computed status (ТЗ гл. 9). */
export type MaintenanceRule = {
  id: string;
  version: number;
  vehicle_card_id: string;
  name: string;
  system_work: string | null;
  work_id: string | null;
  interval_distance: number | null;
  interval_days: number | null;
  remind_distance: number | null;
  remind_days: number | null;
  last_done_on: string | null;
  last_done_odometer: string | null;
  next_due_on: string | null;
  next_due_odometer: string | null;
  state: "active" | "archived";
  /** The rule is kept by the maintenance group of the vehicle. */
  from_group: boolean;
  status: {
    state: "ok" | "soon" | "required" | "unknown";
    base: "work" | "manual_last" | "manual_next" | "none";
    base_on: string | null;
    base_odometer: string | null;
    due_on: string | null;
    due_odometer: string | null;
  };
};

export type MaintenanceTerms = Pick<MaintenanceRule, "interval_distance" | "interval_days" | "remind_distance" | "remind_days">;

/** The rules of a vehicle with the group they come from (customer's decisions of 26.12.2026). */
export type VehicleRules = {
  unit: string;
  odometer: string | null;
  group: { id: string; name: string } | null;
  /** `instead_of` — an own rule stands instead of a rule of the group: what the group has. */
  rules: (MaintenanceRule & { instead_of: MaintenanceTerms | null })[];
};

export type MaintenanceGroupRule = MaintenanceTerms & Pick<MaintenanceRule, "id" | "name" | "system_work" | "work_id">;

/** What the rules of a vehicle may be taken from; those of its model come first. */
export type ReadyRules = {
  groups: (Pick<MaintenanceGroup, "id" | "name" | "unit" | "rules"> & { same_model: boolean })[];
  vehicles: (Pick<GroupVehicle, "id" | "name" | "plate" | "unit"> & { same_model: boolean })[];
};

/** One maintenance schedule of several vehicles (customer's decisions of 26.12.2026). */
export type MaintenanceGroup = {
  id: string;
  version: number;
  name: string;
  unit: string;
  state: "active" | "archived";
  rules: MaintenanceGroupRule[];
  /** Those the employee sees; `hidden` — how many more there are. */
  vehicle_ids: string[];
  hidden: number;
  /** The vehicles by the state of the most pressing of their works. */
  counts: Record<MaintenanceRule["status"]["state"], number>;
  /** Vehicles of the same models that are in no group. */
  outside: number;
  /** The rules may be changed: the employee keeps them in the locations of all its vehicles. */
  changeable: boolean;
};

export type GroupVehicle = {
  id: string;
  name: string;
  plate: string;
  unit: string;
  odometer: string | null;
  rules: (MaintenanceRule & { group_rule_id: string })[];
};

export type MaintenanceGroupDetail = {
  group: MaintenanceGroup;
  vehicles: GroupVehicle[];
  offered: Pick<GroupVehicle, "id" | "name" | "plate" | "unit">[];
};

/** A row of «Maintenance required». The works that fit the rule and the open services of the
 * vehicle come only to those who may make a service (§ 9.1.13). */
export type DueRule = MaintenanceRule & {
  vehicle_name: string;
  unit: string;
  location_id: string | null;
  works?: { id: string; name: string }[];
  arranged?: boolean;
  operations?: {
    id: string;
    version: number;
    number: number;
    state: ServiceOperation["state"];
    reason: string;
    planned_start: string | null;
    location_id: string | null;
    arranged: boolean;
    takes_more: boolean;
  }[];
};

/** A point of a move: a location of the company or «A / Other» (§ 15.1.2). */
export type DeliveryPoint = {
  kind: "location" | "other";
  location: string;
  name: string;
  address: string;
  comment: string;
  lat: string | null;
  lng: string | null;
};

/** A delivery or an internal move (ТЗ гл. 15). */
export type Delivery = {
  id: string;
  version: number;
  number: number;
  state: "planned" | "in_transit" | "completed" | "cancelled" | "annulled";
  order_id: string;
  order_number: number;
  is_internal: boolean;
  vehicle_card_id: string;
  vehicle_name: string | null;
  from: DeliveryPoint;
  to: DeliveryPoint;
  /** There and back: the vehicle returns to the location it leaves; `to.comment` — where. */
  round_trip?: boolean;
  planned_start: string | null;
  planned_end: string | null;
  driver_id: string | null;
  driver_name: string | null;
  actual_start: string | null;
  actual_end: string | null;
  result: string | null;
  result_comment: string;
  end_reason: string;
  driver_overlaps?: { id: string; number: number; planned_start: string | null; planned_end: string | null }[];
  /** The paid position of a client delivery; not shown to a driver of their own trip. */
  service_id?: string | null;
  price?: string | null;
  currency?: string | null;
  expenses?: { id: string; money_movement_id: string; reversed?: boolean; number: number; amount: string; currency: string; article_id: string | null; note: string; posted_at: string | null }[];
  /** The current charge of the delivery and what began on the vehicle after it (§ 15.3.4–15.3.5). */
  charged?: string | null;
  later_operations?: { kind: string; id: string; number?: number; state?: string }[];
};

/** A delivery service of the catalog (§ 15.2.6). */
export type DeliveryService = {
  id: string;
  version: number;
  name: string;
  price: string;
  currency: string;
  state: "active" | "archived";
};

/** A kind of document: a starting one by its code or the company's own by its name (§ 18.1.11). */
export type DocumentKind = { id: string; code: string | null; name: string | null };

/** A document of the company registry (ТЗ гл. 18). */
export type CompanyDocument = {
  id: string;
  version: number;
  number: number;
  title: string;
  kind_id: string;
  document_date: string;
  all_locations: boolean;
  /** «Show to the client» in the personal cabinet (decision Б-2). */
  show_to_client: boolean;
  locations: string[];
  /** § 18.5.4: contexts of other locations chosen as the scope. */
  contexts?: string[];
  valid_until: string | null;
  warn_days: number | null;
  warning: "expiring" | "expired" | null;
  state: "active" | "archived";
  archive_reason: string;
  current_version: { number: number; file_id: string | null; file_name: string; has_content: boolean } | null;
  links?: { id: string; object_type: string; object_id: string }[];
  versions?: { number: number; file_id: string | null; file_name: string; valid_until: string | null; note: string; content: string; created_at: string; signed_pdf: SignedPdf | null; signed_without_pdf: boolean }[];
  template_id: string | null;
  template_version: number | null;
  signing: { state: "none" | "pending" | "signed" | "declined"; version: number | null };
  source_type: string | null;
  source_id: string | null;
};

/** The sealed PDF of a version signed by everyone (decision П-1 of 24.12.2026). */
export type SignedPdf = { state: "making" | "ready" | "failed"; file_id: string | null; separate: boolean; made_at: string | null };

/** The answer of the public check: nothing but what the signed file itself says (decision П-9). */
export type PublicCheck = {
  result: SignedPdfCheck["result"];
  document: { company: string; number: number; version: number; made_at: string } | null;
};

/** What a file someone holds is (decisions П-1, П-2). */
export type SignedPdfCheck = {
  result: "same" | "original" | "changed" | "foreign" | "not_sealed";
  /** The document of the same file, for those who may view it. */
  document: { id: string; number: number; title: string; version: number } | null;
};

/** A signer of one version of a document (§ 18.3.3–18.3.7). */
export type DocumentSigner = {
  id: string;
  version_number: number;
  role: "company" | "client" | "counterparty";
  name: string;
  employment_id: string | null;
  client_id: string | null;
  counterparty_id: string | null;
  is_me: boolean;
  state: "pending" | "signed" | "declined";
  method: "in_app" | "link" | "paper" | "on_screen" | null;
  decided_at: string | null;
  confirmed_contact: string | null;
  comment: string;
  paper_file_id: string | null;
  paper_signed_on: string | null;
  entered_at: string | null;
  /** The image of a signature drawn on the screen (§ 10.2.2). */
  signature_file_id: string | null;
  presented_by_me: boolean;
  emails: string[];
  link: { email: string; expires_at: string } | null;
  /** The last link to download the signed PDF (decisions П-3, П-4 of 24.12.2026). */
  pdf_link: { email: string; expires_at: string; expired: boolean; mailed_at: string | null } | null;
  pdf_emails: string[];
};

export type DocumentSigning = {
  document_version: number;
  status: CompanyDocument["signing"];
  methods: "both" | "in_app" | "paper";
  /** The client may sign on the screen of the employee's device: an act of inspection (§ 18.4.2). */
  on_screen: boolean;
  current_version: number | null;
  sent_version: number | null;
  /** The language of the signing record is asked for an uploaded file; empty — that of the sender. */
  record_language_asked: boolean;
  record_language: string;
  template_signers: string[];
  signers: DocumentSigner[];
  candidates: { role: DocumentSigner["role"]; id: string; name: string }[];
};

/** What a link to the signed PDF shows (decision П-4 of 24.12.2026). */
export type SignedPdfLink = { company: string; title: string; number: number; version_number: number; expires_at: string; timezone: string; separate: boolean; original: string | null };

/** What a personal link shows: only the assigned version (§ 18.3.10). */
export type SigningLink = {
  company: string;
  title: string;
  number: number;
  version_number: number;
  content: string;
  has_file: boolean;
  file_name: string;
  signer_name: string;
  email: string;
  expires_at: string;
};

/** A template: a starting one of the system or the company's own (§ 18.1.5, § 18.2). */
export type DocumentTemplate = {
  id: string;
  version: number;
  system: boolean;
  code: string | null;
  title: string;
  kind_id: string;
  source: "rental" | "order" | "service_operation" | "delivery" | "client" | "vehicle" | "inspection" | "none";
  language: string;
  content: string;
  /** The text laid out, with the fields marked; only of one template asked by its id. */
  html?: string;
  /** What keeps it from being deleted; with `html`. */
  held_by?: "requirement" | "documents" | null;
  required_fields: string[];
  signers: Record<string, boolean>;
  state: "active" | "archived";
  template_version: number;
};

/** A work task of the company (§ 19.1, § 23.9). */
export type WorkTask = {
  id: string;
  version: number;
  number: number;
  title: string;
  priority: "low" | "normal" | "high" | "critical";
  state: "open" | "in_progress" | "waiting" | "paused" | "done" | "cancelled";
  state_note: string;
  location_id: string | null;
  /** § 19.1.7: a context of the location, when the task is narrowed to it. */
  context_id?: string | null;
  assignee_id: string | null;
  assignee_name: string | null;
  is_mine: boolean;
  source: "manual" | "system";
  object_type: string | null;
  object_id: string | null;
  due_at: string | null;
  due_has_time: boolean;
  overdue: boolean;
  created_at: string;
  closed_at: string | null;
  blocked: boolean;
  group_id: string | null;
  /** The tags of the company put on the task. */
  tags: { id: string; name: string; color: string }[];
  repeating: boolean;
  // Detail only.
  reminders: number[];
  checklist_required: boolean;
  checklist: { id: string; text: string; done: boolean; done_at: string | null }[];
  predecessors: { id: string; number: number; title: string; state: string }[];
  series: {
    id: string;
    version: number;
    frequency: "daily" | "weekly" | "monthly";
    weekdays: number[];
    ends_on: string | null;
    next_on: string | null;
    state: "active" | "paused" | "stopped";
    /** § 19.2.2: reminders of every repetition, minutes before its deadline. */
    reminders?: number[];
  } | null;
  series_on: string | null;
  description: string;
  system_event: string | null;
  system_condition: string;
  cancel_reason: string;
  created_by_name: string | null;
  is_creator: boolean;
  links: { id: string; object_type: string; object_id: string }[];
  comments: { id: string; text: string; file_id: string | null; file_name: string; author: string; created_at: string }[];
  history: { id: string; occurred_at: string; actor: { name: string }; action: string; reason: string }[];
  can: { manage: boolean; own: boolean; queue: boolean };
  policy: { executor_may_release: boolean; executor_may_change_due: boolean; overdue_repeat_hours: number; version: number };
};

// Block 8 (ТЗ гл. 10): inspections, templates, policies and damages.
export type InspectionKind = "issue" | "return" | "out_of_rental" | "intermediate";
export type InspectionApplication = "rental" | "service" | "standalone";
export type InspectionState =
  | "draft"
  | "planned"
  | "in_progress"
  | "saved"
  | "cancelled"
  | "terminated"
  | "invalid";

export type InspectionFileItem = {
  file_id: string;
  kind: "photo" | "video";
  position: string | null;
  /** A video is compressed on the server after its upload (decision В-8.1). */
  state?: "ready" | "processing" | "failed";
};

export type TemplatePosition = {
  code: string;
  name?: string;
  enabled: boolean;
  required: boolean;
  count: number;
};

export type DamageEstimate = { amount: string; currency: string };

export type DamageDraftEntry = {
  zone_scheme?: string;
  zone_x?: string | null;
  zone_y?: string | null;
  zone_text?: string;
  description?: string;
  photo_file_ids: string[];
  estimate?: DamageEstimate | null;
  attributed_to_rental?: boolean;
  returns_damage_id?: string | null;
};

export type DamageEvent = {
  id: string;
  kind: "created" | "estimated" | "fixed" | "returned" | "erroneous";
  state_before: string | null;
  state_after: string;
  occurred_at: string;
  odometer: string | null;
  basis_type: "inspection" | "service_job" | null;
  basis_id: string | null;
  estimate: DamageEstimate | null;
  comment: string;
  created_by_user_id: string;
  created_at: string;
  files: { file_id: string; role: "selected" | "fix_result" }[];
};

export type CardDocument = {
  id: string;
  version: number;
  name: string;
  /** The series and the number in one field. */
  number: string;
  /** Who issued the document. */
  issued_by: string;
  valid_from: string | null;
  valid_until: string | null;
  has_file: boolean;
  file_name: string;
  state: "active" | "archived";
  /** Who added the document and when. */
  added_by: string;
  added_at: string;
};

export type Damage = {
  id: string;
  vehicle_card_id: string;
  inspection_id: string;
  rental_id: string | null;
  attributed_to_rental: boolean;
  performed_at: string;
  odometer: string | null;
  odometer_unit: string;
  zone_scheme: string | null;
  zone_x: string | null;
  zone_y: string | null;
  zone_text: string;
  description: string;
  state: "actual" | "fixed" | "erroneous";
  estimate: DamageEstimate | null;
  charged: string | null;
  version: number;
  history?: DamageEvent[];
};

export type Inspection = {
  id: string;
  /** The local draft it was sent from without connection (§ 10.4.3); null — made online. */
  client_draft_id?: string | null;
  vehicle_card_id: string;
  kind: InspectionKind;
  application: InspectionApplication;
  rental_id: string | null;
  service_operation_id: string | null;
  origin: "rental" | "form";
  state: InspectionState;
  check_status: "conducted" | "not_required" | "required_not_done";
  check_required: boolean;
  performed_at: string;
  planned_at: string | null;
  started_at: string | null;
  saved_at: string | null;
  place: {
    kind: "location" | "other";
    location_id: string | null;
    note: string;
    address: string;
    lat: string | null;
    lng: string | null;
  };
  participant: {
    kind: "client" | "counterparty" | "employee" | "other" | null;
    client_id: string | null;
    counterparty_id: string | null;
    employment_id: string | null;
    text: string;
  };
  performer_employment_id: string;
  author_user_id: string;
  entered_at: string;
  odometer: string | null;
  odometer_unit: string;
  fuel: string | null;
  cleanliness: string;
  end_reason: string;
  ended_at: string | null;
  invalidated_reason: string;
  invalidated_at: string | null;
  version: number;
  files: InspectionFileItem[];
  // Detail only.
  template?: { id: string; template_id: string; number: number; positions: TemplatePosition[] } | null;
  damages_draft?: DamageDraftEntry[];
  damages?: Damage[];
};

export type InspectionTemplate = {
  id: string;
  transport: "car" | "motorcycle";
  version: number;
  version_id: string;
  positions: TemplatePosition[];
  base_positions: string[];
  updated_at: string;
};

export type InspectionPolicy = {
  kind: InspectionKind;
  application: InspectionApplication;
  // Null for an issue and a return of a rental: set by the issue policy (§ 14.3.6).
  check_required: boolean | null;
  odometer_required: boolean;
  fuel_required: boolean;
  cleanliness_required: boolean;
  version: number;
};

// --- The tyre fitting (customer's decision of 26.12.2026; ТЗ § 25.8) ----------------------------

type TyreEntry = { id: string; version: number; name: string; state: "active" | "archived" };
/** A column of the table of prices: «Car», «SUV» — the company makes them itself. */
export type TyreVehicleType = TyreEntry & { wheels: number };
/** Special tyres add a percent to the price: RunFlat, a low profile. */
export type TyreSurcharge = TyreEntry & { percent: string };
export type TyrePost = TyreEntry & { location_id: string };
export type TyreWork = TyreEntry & {
  /** A ready complex has one price; the others are counted by the wheel. */
  kind: "complex" | "wheel";
  by_radius: boolean;
  /** The special tyres make it dearer. */
  surcharged: boolean;
};
export type TyrePrice = {
  work_id: string;
  vehicle_type_id: string;
  radius: string | null;
  /** Nothing — the price of the company; a location may have its own. */
  location_id: string | null;
  price: string;
  currency: string;
};

export type TyreCatalog = {
  radii: string[];
  radii_version: number;
  vehicle_types: TyreVehicleType[];
  surcharges: TyreSurcharge[];
  works: TyreWork[];
  posts: TyrePost[];
  /** Nothing — the employee does not see the prices. */
  prices: TyrePrice[] | null;
  currency: string | null;
  minor_units: number;
};

export type TyreJob = {
  id: string;
  work_id: string;
  name: string;
  kind: "complex" | "wheel";
  radius: string | null;
  quantity: number;
  unit_price: string | null;
  price: string | null;
  manual_price: boolean;
  currency: string;
  state: "planned" | "done" | "cancelled";
  executors: { id: string; name: string }[];
};

export type TyreVisit = {
  id: string;
  version: number;
  number: number;
  state: "planned" | "waiting" | "in_progress" | "done" | "cancelled";
  order_id: string;
  order_number: number;
  order_state: string;
  is_internal: boolean;
  client: { id: string; name: string; phone: string } | null;
  vehicle_card_id: string;
  vehicle_name: string;
  plate: string;
  location_id: string;
  vehicle_type_id: string | null;
  vehicle_type_name: string | null;
  radius: string | null;
  rear_radius: string | null;
  surcharges: { id: string; name: string; percent: string }[];
  note: string;
  post_id: string | null;
  post_name: string | null;
  planned_start: string | null;
  planned_end: string | null;
  arrived_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  end_reason: string;
  created_at: string;
  jobs: TyreJob[];
  totals: Record<string, string>;
  price_missing: boolean;
};

/** A location now: its posts, whom to call next, who is to come. */
export type TyreBoard = {
  now: string;
  posts: {
    id: string;
    name: string;
    visit: TyreVisit | null;
    next_appointment: { id: string; number: number; planned_start: string } | null;
  }[];
  working: TyreVisit[];
  queue: (TyreVisit & { by_appointment: boolean })[];
  planned: (TyreVisit & { late: boolean })[];
};

/** The tyre fitting of today in all the locations, for its dashboard. */
export type TyresNow = {
  now: string;
  planned: (TyreVisit & { late: boolean })[];
  /** `next` — of its location: each calls its own. */
  queue: (TyreVisit & { next: boolean })[];
  working: TyreVisit[];
  /** The last ones; `done_count` — all of today. */
  done: (TyreVisit & { unpaid: boolean })[];
  done_count: number;
};

export type RentalBoardRow = {
  id: string;
  number: number | null;
  /** A booking; a rental made ahead of its issue is called a rental. */
  booking: boolean;
  vehicle_card_id: string;
  vehicle_name: string;
  plate: string;
  client: string | null;
  location: string;
  zone: string;
  /** When it is to be issued or returned. */
  at: string | null;
  start: string | null;
  end: string | null;
  delivery: boolean;
  late: boolean;
  /** Why the vehicle cannot be issued now. */
  vehicle_state: "rented" | "service" | "limited" | null;
  next_booking: string | null;
};

type BoardOf<Row> = { count: number; items: Row[] };

/** What is to be done in the rental today; `free` — for whoever may see the vehicles. */
export type RentalBoard = {
  now: string;
  issue: BoardOf<RentalBoardRow>;
  back: BoardOf<RentalBoardRow>;
  late: BoardOf<RentalBoardRow>;
  free: BoardOf<
    Pick<RentalBoardRow, "vehicle_card_id" | "vehicle_name" | "plate" | "location" | "zone" | "next_booking"> & { since: string }
  > | null;
};

export type TyreIntakeVehicle = {
  id: string;
  name: string;
  plate: string;
  relation: "own" | "managed" | "client";
  state: string;
  in_warehouse: boolean;
  exact: boolean;
  client: { id: string; name: string; phone: string; open_orders: { id: string; number: number }[] } | null;
  /** The visits not finished: the vehicle is here, or is to come. */
  current: Pick<TyreVisit, "id" | "version" | "number" | "state" | "location_id" | "planned_start">[];
  last: {
    id: string;
    number: number;
    at: string;
    vehicle_type_id: string | null;
    radius: string | null;
    rear_radius: string | null;
    surcharge_ids: string[];
    works: string[];
  } | null;
};

/** A contact of a company; `id` names it in the public card of the company. */
export type CompanyContact = { id: string; kind: string; value: string; label: string };
