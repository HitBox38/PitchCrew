import { ArrowRight } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { Button } from '@pitchcrew/design-system/button';

export const OpenQuestionChat = ({ thread }: { thread: string }) => (
  <Button
    variant="ghost"
    className="needs-link"
    nativeButton={false}
    render={<Link to="/chat/$thread" params={{ thread }} />}
  >
    Open the conversation <ArrowRight size={14} aria-hidden="true" />
  </Button>
);
