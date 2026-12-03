import { PageContainer, PageHeader } from '../components/PageLayout';
import { TestProjectManagement } from '../components/TestProjectManagement';
import './DataManagementPage.css';

export function DataManagementPage() {
  return (
    <PageContainer className="data-management-page">
      <PageHeader title="指标与标准" />
      <TestProjectManagement />
    </PageContainer>
  );
}
