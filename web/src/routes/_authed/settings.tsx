import { useEffect } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { AgentAccessPanel } from '@/features/agent-access';
import {
  AgentWakeupStatus,
  TelegramSettings,
  useRequestStatusCheck,
} from '@/features/notifications';
import { PageTitle } from '@/shared/ui/PageTitle';

export const Route = createFileRoute('/_authed/settings')({ component: SettingsContent });

function SettingsContent() {
  const { mutate: requestStatusCheck } = useRequestStatusCheck();
  // Opening the page is the moment the owner expects a changed secret to count.
  useEffect(() => requestStatusCheck(), [requestStatusCheck]);

  return (
    <div className="space-y-6">
      <PageTitle>Налаштування</PageTitle>
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Налаштування</h1>
      <TelegramSettings />
      <AgentWakeupStatus />
      <AgentAccessPanel />
    </div>
  );
}
