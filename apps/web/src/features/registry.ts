/** Every expansion screen: drives routes, sidebar and command palette. */
import type { ComponentType } from 'react';
import { GraduationCap, Landmark, LineChart, MapPinned, Share2, ShoppingBag, UsersRound, MessageSquare, Mic, ScanLine, Bot, CheckSquare, Workflow, Activity, BadgeCheck, GitBranch, History, Ruler, Scale, Bug, CalendarCheck, ClipboardList, CloudLightning, Columns3, Droplet, FlaskRound, Leaf, Package, Plane, RefreshCcw, ShieldPlus, SunMedium, Target, TestTube, Tractor, Trophy, Users, Warehouse } from 'lucide-react';

export interface Feature {
  path: string;
  label: string;
  group: 'Operations' | 'Simulation Lab' | 'Insights' | 'Automation' | 'Assistants' | 'Ecosystem';
  icon: typeof Package;
  load: () => Promise<ComponentType>;
}

const ops = () => import('./operations');
const sim = () => import('./scenarios');
const labs = () => import('./labs');
const insights = () => import('./insights');
const automation = () => import('./automation');
const assistant = () => import('./assistant');
const geo = () => import('./geo');
const market = () => import('./market');
const community = () => import('./community');
const shop = () => import('./marketplace');
const collaborate = () => import('./collaborate');

export const FEATURES: Feature[] = [
  { path: '/tasks', label: 'Tasks', group: 'Operations', icon: ClipboardList, load: async () => (await ops()).TasksPage },
  { path: '/workforce', label: 'Workforce', group: 'Operations', icon: Users, load: async () => (await ops()).WorkforcePage },
  { path: '/inventory', label: 'Inventory', group: 'Operations', icon: Package, load: async () => (await ops()).InventoryPage },
  { path: '/equipment', label: 'Equipment', group: 'Operations', icon: Tractor, load: async () => (await ops()).EquipmentPage },
  { path: '/harvest', label: 'Harvest Planner', group: 'Operations', icon: CalendarCheck, load: async () => (await ops()).HarvestPage },
  { path: '/reservoirs', label: 'Water Reservoirs', group: 'Operations', icon: Droplet, load: async () => (await ops()).ReservoirsPage },
  { path: '/disasters', label: 'Disaster Center', group: 'Simulation Lab', icon: CloudLightning, load: async () => (await sim()).DisastersPage },
  { path: '/pests', label: 'Pest Spread', group: 'Simulation Lab', icon: Bug, load: async () => (await sim()).PestPage },
  { path: '/rotation', label: 'Crop Rotation', group: 'Simulation Lab', icon: RefreshCcw, load: async () => (await sim()).RotationPage },
  { path: '/intercropping', label: 'Intercropping', group: 'Simulation Lab', icon: Columns3, load: async () => (await sim()).IntercropPage },
  { path: '/drones', label: 'Drone Center', group: 'Simulation Lab', icon: Plane, load: async () => (await labs()).DronesPage },
  { path: '/soil', label: 'Soil Lab', group: 'Simulation Lab', icon: TestTube, load: async () => (await labs()).SoilPage },
  { path: '/greenhouse', label: 'Greenhouse', group: 'Simulation Lab', icon: Warehouse, load: async () => (await labs()).GreenhousePage },
  { path: '/hydroponics', label: 'Hydroponics', group: 'Simulation Lab', icon: FlaskRound, load: async () => (await labs()).HydroponicsPage },
  { path: '/solar', label: 'Solar & Pumps', group: 'Simulation Lab', icon: SunMedium, load: async () => (await sim()).SolarPage },
  { path: '/carbon', label: 'Carbon', group: 'Simulation Lab', icon: Leaf, load: async () => (await labs()).CarbonPage },
  { path: '/insurance', label: 'Insurance Simulator', group: 'Simulation Lab', icon: ShieldPlus, load: async () => (await sim()).InsurancePage },
  { path: '/optimizer', label: 'Optimiser', group: 'Simulation Lab', icon: Target, load: async () => (await sim()).OptimisePage },
  { path: '/tournament', label: 'Tournament', group: 'Simulation Lab', icon: Trophy, load: async () => (await sim()).TournamentPage },
  { path: '/time-machine', label: 'Time Machine', group: 'Insights', icon: History, load: async () => (await insights()).TimeMachinePage },
  { path: '/risks', label: 'Risk Dashboard', group: 'Insights', icon: Activity, load: async () => (await insights()).RiskPage },
  { path: '/benchmarks', label: 'Benchmarking', group: 'Insights', icon: Scale, load: async () => (await insights()).BenchmarkPage },
  { path: '/versions', label: 'Farm Versions', group: 'Insights', icon: GitBranch, load: async () => (await insights()).VersionsPage },
  { path: '/evaluation', label: 'Model Evaluation', group: 'Insights', icon: Ruler, load: async () => (await insights()).EvaluationPage },
  { path: '/passport', label: 'Farm Passport', group: 'Insights', icon: BadgeCheck, load: async () => (await insights()).PassportPage },
  { path: '/approvals', label: 'Approvals', group: 'Automation', icon: CheckSquare, load: async () => (await automation()).ApprovalsPage },
  { path: '/agents', label: 'Agents', group: 'Automation', icon: Bot, load: async () => (await automation()).AgentsPage },
  { path: '/workflows', label: 'Workflows', group: 'Automation', icon: Workflow, load: async () => (await automation()).WorkflowsPage },
  { path: '/copilot', label: 'FarmTwin AI', group: 'Assistants', icon: MessageSquare, load: async () => (await assistant()).CopilotPage },
  { path: '/voice', label: 'Voice Assistant', group: 'Assistants', icon: Mic, load: async () => (await assistant()).VoicePage },
  { path: '/disease', label: 'Disease Check', group: 'Assistants', icon: ScanLine, load: async () => (await assistant()).DiseasePage },
  { path: '/map', label: 'Farm Map', group: 'Ecosystem', icon: MapPinned, load: async () => (await geo()).MapPage },
  { path: '/market', label: 'Market Prices', group: 'Ecosystem', icon: LineChart, load: async () => (await market()).MarketPage },
  { path: '/schemes', label: 'Government Schemes', group: 'Ecosystem', icon: Landmark, load: async () => (await market()).SchemesPage },
  { path: '/community', label: 'Community', group: 'Ecosystem', icon: UsersRound, load: async () => (await community()).CommunityPage },
  { path: '/marketplace', label: 'Marketplace', group: 'Ecosystem', icon: ShoppingBag, load: async () => (await shop()).MarketplacePage },
  { path: '/collaborate', label: 'Collaboration', group: 'Ecosystem', icon: Share2, load: async () => (await collaborate()).CollaboratePage },
  { path: '/learn', label: 'Learning Missions', group: 'Ecosystem', icon: GraduationCap, load: async () => (await collaborate()).LearnPage },
];

export const FEATURE_GROUPS = ['Operations', 'Simulation Lab', 'Insights', 'Automation', 'Assistants', 'Ecosystem'] as const;
