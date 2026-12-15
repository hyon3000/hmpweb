// Compile as an additional translation unit of occt-import-js 0.0.23.
// Reads WORKERFS input without copying encoded STEP bytes into a vector.
// OCCT still retains its STEP entity model and B-rep in WASM memory.
#ifdef EMSCRIPTEN
#include <emscripten/bind.h>
#include <STEPControl_Reader.hxx>
#include <Interface_Static.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepBndLib.hxx>
#include <Bnd_Box.hxx>
#include <BRep_Tool.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Face.hxx>
#include <TopLoc_Location.hxx>
#include <Poly_Triangulation.hxx>
#include <Standard_Failure.hxx>
#include <array>
#include <algorithm>
#include <gp_Pnt.hxx>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <stdexcept>
#include <string>
using emscripten::val;
static val HmpReadStepPath(const std::string& path,double sag,double angle,const val& sink){
 val out=val::object();out.set("success",false);
 try{
  if(!(std::isfinite(sag)&&sag>0&&std::isfinite(angle)&&angle>0))throw std::runtime_error("Invalid tessellation parameters");
  STEPControl_Reader reader;Interface_Static::SetCVal("xstep.cascade.unit","MM");
  if(reader.ReadFile(path.c_str())!=IFSelect_RetDone)throw std::runtime_error("STEP read failed");
  const int roots=reader.NbRootsForTransfer();if(roots<1)throw std::runtime_error("No STEP roots");
  if(reader.TransferRoots()!=roots)throw std::runtime_error("STEP root transfer incomplete");
  const TopoDS_Shape shape=reader.OneShape();if(shape.IsNull())throw std::runtime_error("Empty STEP shape");
  Bnd_Box box;BRepBndLib::Add(shape,box,Standard_False);if(box.IsVoid()||box.IsOpen())throw std::runtime_error("Invalid STEP bounds");
  double x0,y0,z0,x1,y1,z1;box.Get(x0,y0,z0,x1,y1,z1);const double deflection=(x1-x0+y1-y0+z1-z0)*sag/3.;if(!(deflection>0&&std::isfinite(deflection)))throw std::runtime_error("Invalid STEP deflection");
  BRepMesh_IncrementalMesh mesh(shape,deflection,Standard_False,angle,Standard_False);if(!mesh.IsDone())throw std::runtime_error("STEP tessellation failed");
  std::array<std::uint8_t,4096*50> page{};std::uint32_t used=0;std::uint64_t count=0,faces=0;
  auto flush=[&](){if(used){sink(val(emscripten::typed_memory_view(used*50,page.data())));used=0;}};
  for(TopExp_Explorer ex(shape,TopAbs_FACE);ex.More();ex.Next()){
   const TopoDS_Face face=TopoDS::Face(ex.Current());TopLoc_Location loc;const auto tri=BRep_Tool::Triangulation(face,loc);
   if(tri.IsNull()||tri->NbTriangles()<1)throw std::runtime_error("STEP face without tessellation");++faces;
   for(int i=1;i<=tri->NbTriangles();++i){int a,b,c;tri->Triangle(i).Get(a,b,c);if(face.Orientation()==TopAbs_REVERSED)std::swap(b,c);int ids[3]={a,b,c};auto dst=page.data()+used*50;
    std::memset(dst,0,50);for(int j=0;j<3;++j){if(ids[j]<1||ids[j]>tri->NbNodes())throw std::runtime_error("Invalid triangle index");const gp_Pnt p=tri->Node(ids[j]).Transformed(loc.Transformation());double xyz[3]={p.X(),p.Y(),p.Z()};for(int k=0;k<3;++k){if(!std::isfinite(xyz[k])||std::abs(xyz[k])>std::numeric_limits<float>::max())throw std::runtime_error("Invalid STL coordinate");float f=static_cast<float>(xyz[k]);std::memcpy(dst+12+j*12+k*4,&f,4);}}
    if(++count>0xffffffffULL)throw std::runtime_error("Binary STL facet count overflow");if(++used==4096)flush();
   }
  }
  flush();if(!count)throw std::runtime_error("No STEP triangles");out.set("count",static_cast<double>(count));out.set("faces",static_cast<double>(faces));out.set("success",true);
 }catch(const Standard_Failure& e){out.set("error",std::string(e.GetMessageString()?e.GetMessageString():"OCCT failure"));}catch(const std::exception& e){out.set("error",std::string(e.what()));}return out;
}
EMSCRIPTEN_BINDINGS(hmp_step_path){emscripten::function("HmpReadStepPath",&HmpReadStepPath);}
#endif
