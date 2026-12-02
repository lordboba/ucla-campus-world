import type * as THREE from 'three';
import { LandmarkRoomScene } from '../../classroom/landmarkRoomScene.ts';
import type { RoomInfo } from '../../classroom/roomScene.ts';
import { nearestEntrance } from '../../game/waypoints.ts';
import { BOELTER_HALL_ID, SCI_LAB } from '../../interior/boelterRooms.ts';
import { buildSciLab, SCI_LAB_ROOM } from '../../landmarks/sciLab.ts';
import type { AppContext } from '../context.ts';
import { landmarkList } from './interiorsPlus.ts';
import { isEnterable } from '../../data/campus.ts';
import { socialService } from './social.ts';

class SciLabScene extends LandmarkRoomScene<ReturnType<typeof buildSciLab>> {
  private readonly demoSpot = { x: 0, z: this.layout.depth - 6.5, radius: 1.7 };
  private stopListening?: () => void;

  constructor(info: RoomInfo, private ctx: AppContext) {
    super(info, ctx.game.interactions, buildSciLab(), SCI_LAB_ROOM, 'Leave the robotics lab');
  }

  override enter(): void {
    super.enter();
    const demoId = `${this.id}:robot-demo`;
    this.interactions.add({
      id: demoId, kind: 'robot-demo', owner: this.id, ...this.demoSpot, prompt: 'Do the Eight Clap with the robot',
    });
    this.stopListening = this.ctx.game.bus.on('interact', (event) => {
      if (event.target.id === demoId) event.handled = socialService(this.ctx)?.eightClap() ?? false;
    });
  }

  override update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (this.disposed) return;
    super.update(dt, camera);
    this.room.setCheerTime(socialService(this.ctx)?.system.nearbyEightClapTime(this.demoSpot) ?? null);
  }

  override exit(): void {
    this.stopListening?.();
    this.stopListening = undefined;
    super.exit();
  }
}

export function register(ctx: AppContext): void {
  const { campus, gameplay, interiors } = ctx;
  const building = campus.buildingById.get(BOELTER_HALL_ID);
  if (!building) throw new Error('Boelter Hall is missing from the campus data');
  interiors.addSpecialRoom(building.id, {
    ...SCI_LAB,
    notes: [
      'A former member of the Structures-Computer Interaction Laboratory (SCI) recalls working here alongside the Robotics & Mechanisms Laboratory (RoMeLa).',
      'The island and blue-glass entry draw on photographs of the robotics suite. The SCI bench recreates the ObstaDiff experiment in which a robot reaches through foliage toward a pepper. Room dimensions and equipment placement are approximate.',
    ],
    sources: [
      { title: 'HED · Boelter Hall robotics lab photographs', url: 'https://hed.co/projects/ucla-boelter-hall-robotics/' },
      { title: 'SCI Lab · ObstaDiff experimental setup', url: 'https://arxiv.org/html/2609.10918v1#S4.SS1' },
      { title: 'UCLA Alumni · RoMeLa lab tour and robot Eight Clap', url: 'https://www.youtube.com/watch?v=Do3mfeR1isg' },
      { title: 'UCLA Capital Programs · robotics suite location (PDF)', url: 'https://www.capitalprograms.ucla.edu/PDF/Contract/21987/AdforBids_907033-01.pdf' },
    ],
    create: (info) => new SciLabScene(info, ctx),
  });
  // findable (waypoint target, directory, landmark list) only while Boelter Hall can be entered (THE ENTERABLE RULE,
  // shared/importance.ts: only fleshed-out interiors open; a room in a building without a door is not pointed at)
  if (!isEnterable(building)) return;
  gameplay.guidance.extraTargets.set(SCI_LAB.key, (from) => {
    const [x, z] = nearestEntrance(building, from.x, from.z);
    return { x, z, zone: 'ucla', label: SCI_LAB.title, buildingId: building.id, classroomId: SCI_LAB.key, floor: SCI_LAB.floor, room: SCI_LAB.label };
  });
  campus.addDirectoryEntries([{
    kind: 'classroom', badge: 'Lab', id: SCI_LAB.key, title: SCI_LAB.title, sub: SCI_LAB.subtitle, buildingId: building.id,
    hay: `${SCI_LAB.title} ${SCI_LAB.subtitle} structures-computer interaction laboratory robotics and mechanisms laboratory`,
  }]);
  gameplay.directory?.refresh();
  const landmarks = landmarkList(ctx);
  if (!landmarks.some((entry) => entry.classroomId === SCI_LAB.key)) {
    const [x, z] = building.entrances[0] ?? building.centroid;
    landmarks.push({ id: 'boelter-sci', name: SCI_LAB.title, zone: 'ucla', pos: [x, z], buildingId: building.id, classroomId: SCI_LAB.key, indoor: true });
  }
}
