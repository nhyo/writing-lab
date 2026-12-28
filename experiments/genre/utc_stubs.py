"""UTC 用不到的可选依赖以空模块代替，避免额外下载。真正用到时会报错或显露异常。"""
import importlib.abc, importlib.machinery, sys, types
names = {"pydantic","pandas","huggingface_hub","datasets","sentencepiece","jieba","aistudio_sdk","seqeval","ray","visualdl","rich","dill","multiprocess","colorama","colorlog","paddle2onnx","fastapi","uvicorn","typer","tool_helpers","tiktoken","sacremoses","rouge","scipy","sklearn","tqdm","requests","yaml","filelock","packaging","regex","safetensors"}
# 网页服务与数据集下载代码和推理无关
blocked=("paddlenlp.server","paddlenlp.datasets")
used=set()
class Any_:
    def __init__(self,*a,**k): pass
    def __call__(self,*a,**k):
        return a[0] if len(a)==1 and callable(a[0]) else Any_()
    def __getattr__(self,n):
        if n.startswith("__"): raise AttributeError(n)
        return Any_()
class Mod(types.ModuleType):
    __path__=[]
    def __getattr__(self,n):
        if n.startswith("__"): raise AttributeError(n)
        return type(n,(Any_,Exception),{})
class F(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self,name,path,target=None):
        if name.split(".")[0] in names or name.startswith(blocked):
            used.add(name.split(".")[0]); return importlib.machinery.ModuleSpec(name,self,is_package=True)
    def create_module(self,spec): return Mod(spec.name)
    def exec_module(self,m): pass
class Block(F):
    def find_spec(self,name,path,target=None):
        return super().find_spec(name,path) if name.startswith(blocked) else None
sys.meta_path.insert(0,Block())
sys.meta_path.append(F())  # 排在最后，已安装的优先
