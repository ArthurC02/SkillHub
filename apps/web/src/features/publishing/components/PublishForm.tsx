import { useId } from "react";
import type { DeclarableLicense } from "@skillhub/api-client-ts";
import type { usePublish } from "../publishing.service";
import { DECLARABLE_LICENSES, PUBLISHER_NAME_RULE } from "../publishing.model";

export type Declarations = {
  disabled: boolean;
  needsAttestation: boolean;
  attested: boolean;
  onAttestedChange: (attested: boolean) => void;
  declaresLicense: boolean;
  license: DeclarableLicense | "";
  onLicenseChange: (license: DeclarableLicense | "") => void;
};

export function PublishDeclarations({ declarations }: { declarations: Declarations }) {
  const {
    disabled,
    needsAttestation,
    attested,
    onAttestedChange,
    declaresLicense,
    license,
    onLicenseChange,
  } = declarations;
  return (
    <>
      {needsAttestation && (
        <p>
          <label>
            <input
              type="checkbox"
              disabled={disabled}
              checked={attested}
              onChange={(event) => onAttestedChange(event.target.checked)}
            />{" "}
            我有權散布這些內容
          </label>
        </p>
      )}
      {declaresLicense && (
        <LicenseDeclaration value={license} onChange={onLicenseChange} disabled={disabled} />
      )}
    </>
  );
}

function LicenseDeclaration({
  value,
  onChange,
  disabled,
}: {
  value: DeclarableLicense | "";
  onChange: (license: DeclarableLicense | "") => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <p>
      <label htmlFor={id}>授權條款（選填）</label>
      <br />
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as DeclarableLicense | "")}
        aria-describedby={`${id}-note`}
      >
        <option value="">不聲明</option>
        {DECLARABLE_LICENSES.map((license) => (
          <option key={license} value={license}>
            {license}
          </option>
        ))}
      </select>
      <br />
      <span className="note" id={`${id}-note`}>
        這個小工具是平台依你的描述寫出來的；選一個授權條款，營運者才能把這一次發佈放進公開目錄。
      </span>
    </p>
  );
}

export function PublishForm({
  focusTarget,
  nameInputId,
  name,
  onNameChange,
  declarations,
  disabledReason,
  cannotSubmit,
  publish,
  versionId,
  versionNumber,
  checking,
}: {
  focusTarget: string;
  nameInputId: string;
  name: string;
  onNameChange: (name: string) => void;
  declarations: Declarations;
  disabledReason: string | undefined;
  cannotSubmit: boolean;
  publish: ReturnType<typeof usePublish>;
  versionId: string;
  versionNumber: number;
  checking: boolean;
}) {
  const checkingId = `${nameInputId}-checking`;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        publish.mutate({
          name: name.trim(),
          versionId,
          rightsAttested: declarations.attested,
          declaredLicense: declarations.license,
        });
        document.getElementById(focusTarget)?.focus();
      }}
    >
      <p>
        <label htmlFor={nameInputId}>發佈名稱</label>
        <br />
        <input
          id={nameInputId}
          value={name}
          disabled={publish.isPending || checking}
          aria-describedby={`${nameInputId}-permanent`}
          onChange={(event) => onNameChange(event.target.value)}
          maxLength={64}
          pattern="\s*[a-z0-9]+(-[a-z0-9]+)*\s*"
          required
        />
      </p>
      <p className="note" id={`${nameInputId}-permanent`}>
        首次發佈後，這個小工具的發佈名稱就不能更改。 {PUBLISHER_NAME_RULE}
      </p>
      <PublishDeclarations declarations={declarations} />
      <button
        type="submit"
        disabled={publish.isPending || checking || cannotSubmit}
        aria-describedby={
          checking ? checkingId : disabledReason ? "publish-disabled-reason" : undefined
        }
      >
        {publish.isPending ? "送出中…" : `發佈 v${versionNumber}`}
      </button>
      {checking && (
        <p id={checkingId} role="status">
          正在確認發佈狀態，完成前先暫停發佈。
        </p>
      )}
      {disabledReason && (
        <p className="note" id="publish-disabled-reason">
          {disabledReason}
        </p>
      )}
    </form>
  );
}
