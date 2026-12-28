import type { Dispatch, SetStateAction } from "react";
import type { CreationSnapshotPendingActionEnum } from "@skillhub/api-client-ts";
import type {
  CreationSession,
  CreationSnapshot,
  CreationSessionRead,
} from "../../creation.service";
import type { RunListItem } from "../../../runs";
import { useDeadlinePassed } from "../../../../shared/useDeadlinePassed";
import { buildRoundTimeline } from "../create.model";
import type { Perform } from "../create.commands";
import { ConversationLog } from "./ConversationLog";
import { CreationTrace } from "./CreationTrace";
import {
  BriefCard,
  DiagramDescriptionCard,
  DiagramInterpretationCard,
  DiagramUnderstandingCard,
  DuplicatesCard,
  FetchConsentCard,
  FetchedPages,
  ReferencesCard,
  RoundTimeline,
} from "./SessionCards";
import { DraftCard } from "./DraftCard";

const DIAGRAM_INTERPRETATION_STEPS: ReadonlySet<string> =
  new Set<CreationSnapshotPendingActionEnum>([
    "answer_diagram_uncertainties",
    "confirm_diagram_interpretation",
  ]);

type DiagramAnswers = Record<string, string>;

export function SessionFeed({
  session,
  draftRead,
  thumbs,
  working,
  busy,
  terminal,
  locked,
  latest,
  perform,
  diagramAnswers,
  onDiagramAnswers,
}: {
  session: CreationSession;
  draftRead: CreationSessionRead;
  thumbs: Map<string, string>;
  working: boolean;
  busy: boolean;
  terminal: boolean;
  locked: boolean;
  latest: RunListItem | null | undefined;
  perform: Perform;
  diagramAnswers: DiagramAnswers;
  onDiagramAnswers: Dispatch<SetStateAction<DiagramAnswers>>;
}) {
  const p = session.snapshot;
  const roundTimeline = buildRoundTimeline(p.messages);
  const pastDeadline = useDeadlinePassed(session.deadline);
  const decisionsLocked = locked || pastDeadline;
  return (
    <>
      <ConversationLog
        session={session}
        thumbs={thumbs}
        working={working}
        busy={busy}
        perform={perform}
      />
      {roundTimeline.length > 0 && <RoundTimeline items={roundTimeline} />}
      {p.brief && <BriefCard p={p} locked={decisionsLocked} perform={perform} />}
      {session.state === "needs_reupload" && (
        <p className="system-line">這一步中斷了，Agent 沒能讀出那張圖；請在下面重新上傳同一張。</p>
      )}
      <DiagramCards
        p={p}
        diagramAnswers={diagramAnswers}
        onDiagramAnswers={onDiagramAnswers}
        locked={decisionsLocked}
        perform={perform}
      />
      {p.pending_action === "confirm_fetch" && p.pending_fetch_url && (
        <FetchConsentCard url={p.pending_fetch_url} locked={decisionsLocked} perform={perform} />
      )}
      {!!p.fetches?.length && <FetchedPages fetches={p.fetches} />}
      {(p.references.length > 0 || p.pending_action === "confirm_references") && (
        <ReferencesCard
          references={p.references}
          pendingAction={p.pending_action}
          catalogChecked={p.catalog_checked}
          locked={decisionsLocked}
          perform={perform}
        />
      )}
      {p.pending_action === "confirm_duplicate" && p.duplicates && p.duplicates.length > 0 && (
        <DuplicatesCard
          duplicates={p.duplicates}
          contentHash={p.draft?.content_hash}
          adoptLocked={decisionsLocked}
          locked={locked}
          perform={perform}
        />
      )}
      {p.draft && (
        <DraftCard
          draftRead={draftRead}
          p={p}
          draft={p.draft}
          state={session.state}
          terminal={terminal}
          latest={latest}
          locked={locked}
          perform={perform}
        />
      )}
      <CreationTrace key={session.id} id={session.id} revision={session.revision} />
    </>
  );
}

function DiagramCards({
  p,
  diagramAnswers,
  onDiagramAnswers,
  locked,
  perform,
}: {
  p: CreationSnapshot;
  diagramAnswers: DiagramAnswers;
  onDiagramAnswers: Dispatch<SetStateAction<DiagramAnswers>>;
  locked: boolean;
  perform: Perform;
}) {
  const confirmDescription =
    p.pending_action === "confirm_diagram" && Boolean(p.diagram_description);
  const confirmUnderstanding =
    p.pending_action === "confirm_diagram" &&
    !confirmDescription &&
    Boolean(p.diagram_understanding);
  const confirmInterpretation = DIAGRAM_INTERPRETATION_STEPS.has(p.pending_action);
  return (
    <>
      {p.diagram_understanding && (
        <DiagramUnderstandingCard
          understanding={p.diagram_understanding}
          confirmed={p.diagram_confirmed}
          pendingAction={p.pending_action}
          decisionTarget={confirmUnderstanding}
          locked={locked}
          perform={perform}
        />
      )}
      {p.diagram_description && (
        <DiagramDescriptionCard
          description={p.diagram_description}
          confirmed={p.diagram_description_confirmed}
          pendingAction={p.pending_action}
          decisionTarget={confirmDescription}
          locked={locked}
          perform={perform}
        />
      )}
      {p.diagram_interpretation && (
        <DiagramInterpretationCard
          interpretation={p.diagram_interpretation}
          confirmed={p.diagram_confirmed}
          pendingAction={p.pending_action}
          decisionTarget={confirmInterpretation}
          answers={diagramAnswers}
          onAnswer={(uncertaintyID, answer) =>
            onDiagramAnswers((old) => ({ ...old, [uncertaintyID]: answer }))
          }
          locked={locked}
          perform={perform}
        />
      )}
    </>
  );
}
