import type { WorkflowMode } from '../types/workflow';

export type SampleDiagram = {
  id: string;
  title: string;
  subtitle: string;
  filename: string;
  imageUrl: string;
  recommendedMode: WorkflowMode;
  defaultSchema: string;
  defaultNotes?: string;
};

export const SAMPLE_DIAGRAMS: SampleDiagram[] = [
  {
    id: 'college',
    title: 'University ER Notebook',
    subtitle: '4 entities · Clarification + clean Create DDL',
    filename: 'university_er_notebook.jpg',
    imageUrl: '/src/assets/images/sample_er_college_1795799125894.jpg',
    recommendedMode: 'create',
    defaultSchema: 'college_db',
  },
  {
    id: 'ecommerce',
    title: 'E-Commerce Whiteboard',
    subtitle: 'Includes reserved keyword "order" · Triggers self-repair',
    filename: 'ecommerce_orders_whiteboard.jpg',
    imageUrl: '/src/assets/images/sample_er_ecommerce_1795799125395.jpg',
    recommendedMode: 'update',
    defaultSchema: 'ecommerce_v1',
    defaultNotes: 'Add Category entity and update Order to Product relationship',
  },
  {
    id: 'blurry',
    title: 'Blurry Whiteboard Photo',
    subtitle: 'Unreadable glare · Tests error recovery state',
    filename: 'blurry_whiteboard_glare.jpg',
    imageUrl: '/src/assets/images/sample_er_blurry_1795799126737.jpg',
    recommendedMode: 'create',
    defaultSchema: 'test_schema',
  },
];
