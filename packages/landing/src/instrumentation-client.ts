import { analytics } from './Analytics/client';

// Start the consent-checked import before hydration. The footer can mount much later.
void analytics.setEnabled(true);
