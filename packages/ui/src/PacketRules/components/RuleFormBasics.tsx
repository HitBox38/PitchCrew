import { Input } from '@pitchcrew/design-system/input';
import { Checkbox } from '@pitchcrew/design-system/checkbox';
import { FormSelect } from '@/FormSelect/index.tsx';
import { packetDocumentLabels } from '@pitchcrew/core/packet-documents';
import { fieldDocuments, fieldText, ruleFormKey, type RuleDraft } from '../form-helpers.ts';

export interface RuleFormProps {
  rule: RuleDraft;
  index: number;
  change: (patch: Record<string, unknown>) => void;
}
export const RuleFormBasics = ({ rule, index, change }: RuleFormProps) => {
  const documents = fieldDocuments(rule);
  const selectedDocuments = new Set(documents);
  return (
    <>
      <div className="settings-field-grid">
        <div className="field">
          <label htmlFor={ruleFormKey(index, 'id')}>Rule name</label>
          <Input
            id={ruleFormKey(index, 'id')}
            value={fieldText(rule.id)}
            onChange={(event) => change({ id: event.target.value })}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            aria-describedby={ruleFormKey(index, 'id-help')}
          />
          <p id={ruleFormKey(index, 'id-help')} className="quiet font-normal">
            Use lowercase words separated by dashes.
          </p>
        </div>
        <FormSelect
          id={ruleFormKey(index, 'severity')}
          label="When this rule fails"
          value={fieldText(rule.severity)}
          onValueChange={(severity) => change({ severity })}
          options={[
            { value: 'error', label: 'Block the packet' },
            { value: 'warn', label: 'Show a warning' },
          ]}
        />
      </div>
      <fieldset>
        <legend className="settings-legend">Apply to</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {Object.entries(packetDocumentLabels).map(([value, label]) => (
            <label className="checkbox-label" key={value}>
              <Checkbox
                checked={selectedDocuments.has(value)}
                onCheckedChange={(checked) =>
                  change({
                    documents: checked
                      ? [...documents, value]
                      : documents.filter((entry) => entry !== value),
                  })
                }
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
};
