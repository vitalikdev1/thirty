import { Helmet } from '@dr.pogodin/react-helmet';
import { doNotTranslate } from 'twenty-shared/i18n';

import { useWorkspaceSurface } from '@/ui/layout/hooks/useWorkspaceSurface';

type PageTitleProps = {
  title: string;
};

export const PageTitle = (props: PageTitleProps) => {
  const workspaceSurface = useWorkspaceSurface();

  if (workspaceSurface.type === 'side-panel') {
    return null;
  }

  const productName = doNotTranslate('Thirty CRM');
  const title =
    props.title && props.title !== productName
      ? `${props.title} · ${productName}`
      : productName;

  return (
    <Helmet>
      <title>{title}</title>
    </Helmet>
  );
};
