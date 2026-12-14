import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";
import {wheelCorner,type Layer} from "./assembly";

// Supplementary cutaways in metres. The scanned livery mesh supplies the exterior.
export function internals(root:T.Group):Layer[]{
  const layers:Layer[]=[];
  const metal=(color:number,roughness=.32)=>new T.MeshStandardMaterial({color,metalness:.81,roughness});
  const alloy=metal(0x9198a2),dark=metal(0x30343a,.51),brass=metal(0xbb8855);
  const ceramic=new T.MeshStandardMaterial({color:0x45464a,roughness:.76,metalness:.22});
  function layer(id:number,label:string,offset:T.Vector3,corner=-1){
    const group=new T.Group();
    root.add(group);
    layers.push({group,label,offset,id,corner,internal:true});
    return group;
  }
  function mesh(group:T.Group,geometry:T.BufferGeometry,material:T.Material,x:number,y:number,z:number){
    const item=new T.Mesh(geometry,material);
    item.position.set(x,y,z);
    item.castShadow=true;
    group.add(item);
    return item;
  }
  function disc(group:T.Group,r:number,bore:number,depth:number,mat:T.Material){
    const profile=[[bore,-depth],[r-.003,-depth],[r,-depth+.002],[r,depth-.002],[r-.003,depth],[bore,depth],[bore,-depth]];
    const geo=new T.LatheGeometry(profile.map(([x,y])=>new T.Vector2(x,y)),96);
    mesh(group,geo,mat,0,0,0).rotation.x=Math.PI/2;
  }
  for(const sign of [-1,1]){
    for(const x of [-1.52,2.065]){
      function wheel(label:string,distance:number){
        // Start on the inboard side of the rim. Keep the stack ordered even at minimum travel.
        // Pack the stack inside the rim at rest, preserving the pin and pad gaps.
        const seated=.675+.4*distance;
        const group=layer(1,label,new T.Vector3(0,0,sign*(.91+distance-seated)),wheelCorner(x,sign));
        group.position.set(x,.36,sign*seated);
        return group;
      }
      const rotor=wheel("Ventilated carbon disc",.32);
      disc(rotor,.161,.087,.016,ceramic);
      const hub=wheel("Hub and drive pins",.02);
      disc(hub,.099,.039,.032,alloy);
      const bearing=wheel("Bearing race",.57);
      disc(bearing,.073,.039,.016,dark);
      const bolts=new T.CylinderGeometry(.009,.009,.046,6);
      for(let i=0;i<10;i++){
        const a=i*Math.PI/5;
        mesh(hub,bolts,brass,.076*Math.sin(a),.076*Math.cos(a),sign*.034).rotation.x=Math.PI/2;
      }
      const vents=new T.InstancedMesh(new T.CylinderGeometry(.0024,.0024,.005,8),dark,240);
      const point=new T.Object3D();
      for(let i=0;i<240;i++){
        const a=i*Math.PI/60;
        point.position.set(.159*Math.sin(a),.159*Math.cos(a),i<120?-.006:.006);
        point.rotation.z=-a;point.updateMatrix();vents.setMatrixAt(i,point.matrix);
      }
      rotor.add(vents);
      const caliper=wheel("Brake caliper",.32);
      caliper.userData.lift=.34;
      mesh(caliper,new RoundedBoxGeometry(.028,.16,.154,4,.008),alloy,.183,0,0);
      for(const side of [-1,1]){
        mesh(caliper,new RoundedBoxGeometry(.087,.202,.029,5,.012),alloy,.142,0,side*.076);
        for(const y of [-.058,0,.058]){
          mesh(caliper,new T.CylinderGeometry(.023,.036,.036,32),dark,.132,y,side*.08).rotation.x=Math.PI/2;
        }
      }
      for(const side of [-1,1]){
        const pad=wheel(side>0?"Outer brake pad":"Inner brake pad",side>0?.445:.19);
        mesh(pad,new RoundedBoxGeometry(.049,.146,.013,3,.006),ceramic,.117,0,0);
      }
    }
    const cooler=layer(3,"Heat exchanger",new T.Vector3(.06,.34,1.04*sign));
    cooler.position.set(.39,.31,.43*sign);
    cooler.rotation.y=.32*sign;
    mesh(cooler,new RoundedBoxGeometry(.59,.34,.08,3,.019),dark,0,0,0);
    const fins=new T.InstancedMesh(new T.BoxGeometry(.003,.305,.083),alloy,85);
    for(let i=0;i<85;i++)fins.setMatrixAt(i,new T.Matrix4().makeTranslation(-.265+i*.0063,0,0));
    cooler.add(fins);
    for(const direction of [-1,1]){
      const pipes=layer(3,"Coolant lines",new T.Vector3(0,.34,.65*sign));
      pipes.position.y=-.06;
      const path=new T.CatmullRomCurve3([new T.Vector3(.2,.38,.4*sign),new T.Vector3(.56,.4+direction*.12,.47*sign),new T.Vector3(.79,.45,.2*sign)]);
      mesh(pipes,new T.TubeGeometry(path,32,.018,16),alloy,0,0,0);
    }
  }
  for(let i=0;i<8;i++){
    const gear=layer(5,"Gear cluster",new T.Vector3(.08+i*.038,.49,0));
    gear.position.set(1.46+i*.044,.33,0);
    gear.rotation.y=Math.PI/2;
    const radius=.12-i*.006;
    disc(gear,radius,.034,.014,alloy);
    const teeth=new T.InstancedMesh(new T.BoxGeometry(.012,.013,.027),alloy,36);
    for(let j=0;j<36;j++){
      const a=j*Math.PI/18;
      teeth.setMatrixAt(j,new T.Matrix4().makeRotationZ(a).setPosition(radius*Math.cos(a),radius*Math.sin(a),0));
    }
    gear.add(teeth);
  }
  return layers;
}
