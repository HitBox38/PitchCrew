import { useState } from 'react';
import type { RuntimeId } from '@pitchcrew/core';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@pitchcrew/design-system/accordion';
import { ConnectionEditor } from './components/ConnectionEditor.tsx';

export const RuntimeConnectionSettings = (props: {
  runtime: RuntimeId;
  blocked: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onWorkingChange: (working: boolean) => void;
  onSaved: () => void;
  recovery?: boolean;
}) => {
  const recovery = !!props.recovery;
  const [userVisited, setUserVisited] = useState(false);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [recoverySeen, setRecoverySeen] = useState(false);
  if (recovery !== recoverySeen) {
    setRecoverySeen(recovery);
    if (recovery) {
      setUserVisited(true);
      setUserOpen(true);
    }
  }
  const open = userOpen ?? recovery;
  const visited = userVisited || open;
  return (
    <Accordion
      value={open ? ['credentials'] : []}
      onValueChange={(value) => {
        const next = value.includes('credentials');
        setUserOpen(next);
        setUserVisited(true);
      }}
    >
      <AccordionItem value="credentials">
        <AccordionTrigger>
          <span>Credentials and provider settings</span>
        </AccordionTrigger>
        <AccordionContent keepMounted>
          {visited ? <ConnectionEditor {...props} /> : null}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
